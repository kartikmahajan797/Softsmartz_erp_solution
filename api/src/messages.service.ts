import { randomUUID } from "node:crypto";
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { createTransport } from "nodemailer";
import type { PoolClient } from "pg";
import { Database } from "./database";
import { tenantFeatures } from "./entitlements";

/*
 * Outgoing messages. Everything is written to tenant_outbox first and sent from here, so a provider
 * being down only delays a message. WhatsApp goes through Meta's Cloud API and email through SMTP; a
 * channel without credentials in the environment is "not set up" and refuses new messages.
 */

export type Channel = "whatsapp" | "sms" | "email";
type Json = Record<string, any>;
const MAX_ATTEMPTS = 5;
const DAY = 864e5;
const istNow = () => new Date(Date.now() + 5.5 * 36e5);
const inr = (n: number) => `Rs ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dmy = (d: string) => d.split("-").reverse().join("-");

export function channels(): Record<Channel, boolean> {
  const e = process.env;
  return { whatsapp: !!(e.WHATSAPP_TOKEN && e.WHATSAPP_PHONE_ID && e.WHATSAPP_TEMPLATE), email: !!(e.SMTP_URL && e.MAIL_FROM), sms: false };
}

/** Indian mobile number as digits with country code, or "" if it is not one. */
export function mobile(phone: unknown) {
  const d = String(phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d;
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : "";
}
export const emailOk = (v: unknown) => typeof v === "string" && v.length <= 200 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(v);

export interface OpenInvoice { number: string; dueDate: string; balance: number }
export function openInvoices(rows: Json[]): OpenInvoice[] {
  return rows.filter((i) => i.status === "posted").map((i) => {
    const total = Math.round((i.lines as Json[]).reduce((a, l) => a + l.qty * l.rate * (1 - l.discountPct / 100) * (1 + l.gstRate / 100), 0));
    return { number: i.number, dueDate: i.dueDate, balance: Math.round((total - i.paid - (i.credited ?? 0)) * 100) / 100 };
  }).filter((i) => i.balance > 0);
}

export function reminderText(company: string, party: string, open: OpenInvoice[], today: string) {
  const sum = (l: OpenInvoice[]) => l.reduce((a, i) => a + i.balance, 0);
  const late = open.filter((i) => i.dueDate < today);
  const list = open.slice(0, 5).map((i) => `${i.number} (${inr(i.balance)}, due ${dmy(i.dueDate)})`).join("; ");
  return `Dear ${party}, this is a payment reminder from ${company}. ${inr(sum(open))} is outstanding${late.length ? `, of which ${inr(sum(late))} is past due` : ""}: ${list}${open.length > 5 ? ` and ${open.length - 5} more` : ""}. Please ignore this if you have already paid.`;
}

export async function queueMessage(client: Pick<PoolClient, "query">, m: { tenantId: string; channel: Channel; recipient: string; subject: string; body: string; doc?: string; dedupe: string; by: string }) {
  const r = await client.query(
    `INSERT INTO tenant_outbox (id, tenant_id, channel, recipient, subject, body, doc, dedupe_key, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`,
    [`msg_${randomUUID().replace(/-/g, "").slice(0, 20)}`, m.tenantId, m.channel, m.recipient, m.subject, m.body, m.doc ?? null, m.dedupe, m.by]);
  return r.rowCount === 1;
}

@Injectable()
export class MessagesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("Messages");
  private timer?: NodeJS.Timeout;
  private busy = false;
  private remindedAt = 0;

  constructor(private readonly database: Database) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), Number(process.env.MESSAGE_POLL_MS ?? 15_000));
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      if (Date.now() - this.remindedAt > 15 * 60_000) {
        this.remindedAt = Date.now();
        await this.scheduleReminders();
      }
      while (await this.sendNext());
    } catch (error) {
      this.log.error(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }

  /** Reminders on the days each company chose, between 10:00 and 19:00 Indian time. One per invoice and step. */
  async scheduleReminders(now = istNow()) {
    if (now.getUTCHours() < 10 || now.getUTCHours() >= 19) return;
    const today = now.toISOString().slice(0, 10);
    const on = channels();
    const tenants = await this.database.pool.query(
      `SELECT s.tenant_id, s.payload, t.payload AS tenant FROM tenant_settings s JOIN platform_tenants t ON t.id = s.tenant_id
       WHERE s.key = 'notifications' AND s.payload->>'reminderEnabled' = 'true' AND t.payload->>'status' NOT IN ('suspended', 'offboarding')`);
    for (const { tenant_id: tenantId, payload, tenant } of tenants.rows) {
      if (!(await tenantFeatures(this.database.pool, tenant.plan, tenant.overrides)).includes("notify.whatsapp")) continue;
      for (const step of (payload.reminders ?? []) as { offset: number; channel: Channel }[]) {
        if (!on[step.channel] || !Number.isInteger(step.offset)) continue;
        const due = new Date(Date.parse(today) - step.offset * DAY).toISOString().slice(0, 10);
        const r = await this.database.pool.query(
          `SELECT f.payload AS invoice, c.payload AS customer FROM tenant_finance_records f
           JOIN tenant_sales_records c ON c.tenant_id = f.tenant_id AND c.kind = 'customer' AND c.id = f.payload->>'customerId'
           WHERE f.tenant_id = $1 AND f.kind = 'invoice' AND f.payload->>'dueDate' = $2`, [tenantId, due]);
        for (const { invoice, customer } of r.rows) {
          const [open] = openInvoices([invoice]);
          const to = step.channel === "email" ? (emailOk(customer.email) ? customer.email : "") : mobile(customer.phone);
          if (!open || !to) continue;
          await queueMessage(this.database.pool as unknown as PoolClient, {
            tenantId, channel: step.channel, recipient: to, subject: `Payment reminder: ${open.number}`, body: reminderText(tenant.name, customer.name, [open], today),
            doc: open.number, dedupe: `auto:${invoice.id}:${step.offset}:${step.channel}`, by: "Automatic reminder",
          });
        }
      }
    }
  }

  /** Claim one due message, send it, and record what happened. A claim lapses after 5 minutes in case this process dies. */
  private async sendNext() {
    const on = Object.entries(channels()).filter(([, ok]) => ok).map(([c]) => c);
    if (!on.length) return false;
    const claimed = await this.database.pool.query(
      `UPDATE tenant_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
       WHERE id = (SELECT id FROM tenant_outbox WHERE status IN ('queued', 'sending') AND next_attempt_at <= now() AND channel = ANY($1::text[]) ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`, [on]);
    const m = claimed.rows[0];
    if (!m) return false;
    try {
      if (m.attempts > MAX_ATTEMPTS) throw Object.assign(new Error(m.last_error ?? "Gave up after several attempts"), { final: true });
      await (m.channel === "email" ? this.email(m) : this.whatsapp(m));
      await this.database.pool.query("UPDATE tenant_outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = $1", [m.id]);
    } catch (error) {
      const final = (error as { final?: boolean }).final || m.attempts >= MAX_ATTEMPTS;
      await this.database.pool.query(
        "UPDATE tenant_outbox SET status = $2, last_error = $3, next_attempt_at = now() + make_interval(mins => $4) WHERE id = $1",
        [m.id, final ? "failed" : "queued", (error instanceof Error ? error.message : String(error)).slice(0, 300), 2 ** m.attempts]);
    }
    return true;
  }

  /** WhatsApp only allows a business to start a chat with an approved template: one with a single {{1}} for the text. */
  private async whatsapp(m: Json) {
    const e = process.env;
    const response = await fetch(`${e.WHATSAPP_API_URL ?? "https://graph.facebook.com/v21.0"}/${e.WHATSAPP_PHONE_ID}/messages`, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${e.WHATSAPP_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to: m.recipient, type: "template",
        template: { name: e.WHATSAPP_TEMPLATE, language: { code: e.WHATSAPP_TEMPLATE_LANG ?? "en" }, components: [{ type: "body", parameters: [{ type: "text", text: String(m.body).replace(/\s+/g, " ").slice(0, 1000) }] }] },
      }),
    });
    if (response.ok) return;
    const problem = (await response.json().catch(() => null)) as Json | null;
    // A rejected request will be rejected again; only limits and server faults are worth retrying.
    throw Object.assign(new Error(`WhatsApp: ${problem?.error?.message ?? response.status}`), { final: response.status >= 400 && response.status < 500 && response.status !== 429 });
  }

  private async email(m: Json) {
    const transport = createTransport(process.env.SMTP_URL!);
    try {
      await transport.sendMail({ from: process.env.MAIL_FROM, to: m.recipient, subject: m.subject, text: m.body });
    } finally {
      transport.close();
    }
  }
}
