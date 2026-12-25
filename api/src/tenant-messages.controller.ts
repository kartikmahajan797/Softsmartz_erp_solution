import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Post, Req } from "@nestjs/common";
import { Database } from "./database";
import { type Channel, channels, emailOk, mobile, openInvoices, queueMessage, reminderText } from "./messages.service";
import type { RequestWithCookies } from "./platform-guard";
import { writeAudit } from "./tenant-audit";
import { requireFeature, requireTenantUser } from "./tenant-guard";

const ROLES = ["owner", "accountant"];

/** Payment reminders to customers, and what has been sent. The text is written here from the company's own invoices. */
@Controller("v1/tenant/messages")
export class TenantMessagesController {
  constructor(private readonly database: Database) {}

  @Get()
  async list(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    if (!ROLES.includes(user.role)) throw new ForbiddenException("Your role cannot see messages");
    const r = await this.database.pool.query(
      `SELECT id, channel, recipient, subject, body, doc, status, attempts, last_error AS "lastError", created_by AS "by", created_at AS "createdAt", sent_at AS "sentAt"
       FROM tenant_outbox WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`, [user.tenantId]);
    return { channels: channels(), messages: r.rows };
  }

  @Post("reminders")
  @HttpCode(200)
  async remind(@Req() request: RequestWithCookies, @Body() body: { channel?: unknown; customerIds?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "notify.whatsapp");
    if (!ROLES.includes(user.role)) throw new ForbiddenException("Your role cannot send reminders");
    if (["suspended", "offboarding"].includes(user.tenantStatus)) throw new ForbiddenException("This workspace is read-only");
    const channel = body?.channel as Channel;
    const ids = body?.customerIds;
    if (!["whatsapp", "email", "sms"].includes(channel) || !Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every((x) => typeof x === "string")) throw new BadRequestException("Choose customers and a channel");
    if (!channels()[channel]) throw new BadRequestException(`${channel === "email" ? "Email" : channel === "sms" ? "SMS" : "WhatsApp"} is not set up on the server yet`);
    const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const company = (await client.query("SELECT payload->>'name' AS name FROM platform_tenants WHERE id = $1", [user.tenantId])).rows[0].name as string;
      const queued: string[] = [];
      const skipped: { name: string; reason: string }[] = [];
      for (const id of new Set(ids as string[])) {
        const c = (await client.query("SELECT payload FROM tenant_sales_records WHERE tenant_id = $1 AND kind = 'customer' AND id = $2", [user.tenantId, id])).rows[0]?.payload;
        if (!c) continue;
        const invoices = await client.query("SELECT payload FROM tenant_finance_records WHERE tenant_id = $1 AND kind = 'invoice' AND payload->>'customerId' = $2", [user.tenantId, id]);
        const open = openInvoices(invoices.rows.map((r) => r.payload)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const to = channel === "email" ? (emailOk(c.email) ? c.email : "") : mobile(c.phone);
        if (!open.length) skipped.push({ name: c.name, reason: "nothing outstanding" });
        else if (!to) skipped.push({ name: c.name, reason: channel === "email" ? "no email address" : "no valid mobile number" });
        else if (await queueMessage(client, { tenantId: user.tenantId, channel, recipient: to, subject: `Payment reminder from ${company}`, body: reminderText(company, c.name, open, today), dedupe: `manual:${id}:${today}:${channel}`, by: user.name })) queued.push(c.name);
        else skipped.push({ name: c.name, reason: "already reminded today" });
      }
      if (queued.length) await writeAudit(client, user, { module: "Finance", action: "create", summary: `Payment reminder by ${channel} to ${queued.join(", ")}` });
      await client.query("COMMIT");
      return { queued: queued.length, skipped };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
