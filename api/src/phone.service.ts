import { createHmac, timingSafeEqual } from "node:crypto";
import { BadRequestException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { runAutomation } from "./ai-automations";
import { getAi, inr, type Json, listAi, newId, nowIst, putAi, settingsOf, todayIst, withAiLock } from "./ai-records";
import { ClaudeService } from "./claude.service";
import { Database } from "./database";
import { tenantFeatures } from "./entitlements";
import { mobile, openInvoices } from "./messages.service";
import { TABLES } from "./tenant-records";

/*
 * Phone calls by AI agents. Twilio carries the call and turns speech into text and back; Claude decides
 * what to say. Twilio calls our webhooks (ai-voice.controller.ts) at each step.
 */

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_TURNS = 30;
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const e164 = (n: unknown) => { const m = mobile(n); if (m) return `+${m}`; const d = String(n ?? "").replace(/[^\d+]/g, ""); return /^\+\d{8,15}$/.test(d) ? d : ""; };

@Injectable()
export class PhoneService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("AI");
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(private readonly database: Database, private readonly claude: ClaudeService) {}

  get connected() {
    const e = process.env;
    return !!(e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && e.PUBLIC_API_URL) && this.claude.connected;
  }
  private base = () => process.env.PUBLIC_API_URL!.replace(/\/+$/, "");

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), Number(process.env.AI_POLL_MS ?? 60_000));
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Twilio signs each webhook with our auth token; anything else is refused. */
  validSignature(path: string, body: Record<string, string>, signature: unknown) {
    const token = process.env.TWILIO_AUTH_TOKEN;
    if (!token || !process.env.PUBLIC_API_URL || typeof signature !== "string") return false;
    const text = this.base() + path + Object.keys(body).sort().map((k) => k + body[k]).join("");
    const want = Buffer.from(createHmac("sha1", token).update(text).digest("base64"));
    const got = Buffer.from(signature);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  private async tenant(id: string) {
    const t = (await this.database.pool.query("SELECT payload FROM platform_tenants WHERE id = $1", [id])).rows[0]?.payload as Json | undefined;
    return { id, name: String(t?.name ?? "the company"), status: String(t?.status ?? ""), features: await tenantFeatures(this.database.pool, t?.plan, t?.overrides) };
  }

  /** Start an outbound call. Every rule is checked here, whoever asked for it. */
  async place(tenantId: string, agentId: string, to: { partyId?: string; name: string; company?: string; phone: string; campaignId?: string; targetId?: string; ref?: string }): Promise<Json> {
    if (!this.connected) throw new ServiceUnavailableException("Calling is not connected. Add the Twilio and Claude keys and PUBLIC_API_URL to api/.env.");
    const phone = e164(to.phone);
    if (!phone) throw new BadRequestException(`${to.name} has no valid phone number`);
    const { call, from } = await withAiLock(this.database.pool, tenantId, async (client) => {
      const s = await settingsOf(client, tenantId);
      const agent = await getAi(client, tenantId, "agent", agentId);
      if (!agent || agent.kind !== "voice_outbound" || agent.status !== "live") throw new BadRequestException("Choose an outbound agent that is live");
      const now = nowIst();
      const time = now.slice(11, 16);
      const hours = agent.guardrails?.callingHours ?? s.callingWindow;
      if (!s.callingDays.includes(DAYS[new Date(`${now}Z`).getUTCDay()]) || time < s.callingWindow.from || time >= s.callingWindow.to || time < hours.from || time >= hours.to) throw new BadRequestException("Outside calling hours");
      const calls = await listAi(client, tenantId, "call", 2000);
      const month = calls.filter((c) => String(c.startedAt).startsWith(now.slice(0, 7)));
      if (month.reduce((a, c) => a + (c.durationSec ?? 0), 0) / 60 >= s.monthlyMinutes) throw new BadRequestException("The monthly call minutes are used up");
      const cutoff = new Date(Date.parse(`${now}Z`) - 30 * 60_000).toISOString().slice(0, 19);
      if (calls.filter((c) => c.status === "live" && c.startedAt > cutoff).length >= s.maxConcurrentCalls) throw new BadRequestException("The limit of calls at the same time is reached");
      const line = (s.numbers as Json[]).find((n) => n.direction === "outbound" && n.agentId === agentId) ?? (s.numbers as Json[]).find((n) => n.direction === "outbound");
      const from = e164(line?.number);
      if (!from) throw new BadRequestException("Add an outbound number in AI settings");
      const call: Json = {
        id: newId("call"), agentId, direction: "outbound", partyId: to.partyId, name: to.name, company: to.company ?? to.name, phone, startedAt: now, durationSec: 0, status: "live", outcome: "no_answer", sentiment: "neutral",
        language: s.defaultLanguage, summary: "Call in progress.", transcript: [], extracted: to.ref ? [{ label: "About", value: to.ref }] : [], actions: [], campaignId: to.campaignId, targetId: to.targetId, costInr: 0,
      };
      await putAi(client, tenantId, "call", call);
      return { call, from };
    });
    try {
      const url = `${this.base()}/v1/ai/voice/${call.id}`;
      const response = await fetch(`${process.env.TWILIO_API_URL ?? "https://api.twilio.com"}/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Calls.json`, {
        method: "POST", signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}` },
        body: new URLSearchParams({ To: phone, From: from, Url: `${url}/answer`, StatusCallback: `${url}/status`, Timeout: "30", TimeLimit: "600" }),
      });
      if (!response.ok) throw new Error(`Twilio: ${((await response.json().catch(() => null)) as Json | null)?.message ?? response.status}`);
      return call;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Twilio could not be reached";
      await putAi(this.database.pool, tenantId, "call", { ...call, status: "failed", summary: reason });
      throw new ServiceUnavailableException(reason);
    }
  }

  private async findCall(callId: string) {
    const r = await this.database.pool.query("SELECT tenant_id, payload FROM tenant_ai_records WHERE kind = 'call' AND id = $1", [callId]);
    return r.rows[0] ? { tenantId: r.rows[0].tenant_id as string, call: r.rows[0].payload as Json } : null;
  }

  private speak(text: string, s: Json, then: string) {
    const lang = s.defaultLanguage === "en" ? "en-IN" : "hi-IN";
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Aditi" language="${lang}">${xml(text)}</Say>${then}</Response>`;
  }
  private listen(callId: string, s: Json) {
    const lang = s.defaultLanguage === "en" ? "en-IN" : "hi-IN";
    // actionOnEmptyResult: silence comes back to us too, so the agent can prompt or hang up.
    return `<Gather input="speech" language="${lang}" speechTimeout="auto" timeout="6" actionOnEmptyResult="true" action="${xml(`${this.base()}/v1/ai/voice/${callId}/turn`)}" method="POST"/>`;
  }

  /** What the agent knows. Balances are only used when we made the call: a caller's number can be faked. */
  private async facts(tenantId: string, call: Json) {
    if (!call.partyId || call.direction !== "outbound") return "";
    const q = async (table: string, kind: string, field: string) => (await this.database.pool.query(`SELECT payload FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND payload->>'${field}' = $3 ORDER BY created_at DESC LIMIT 100`, [tenantId, kind, call.partyId])).rows.map((r) => r.payload as Json);
    const [invoices, orders, pos] = await Promise.all([q(TABLES.finance, "invoice", "customerId"), q(TABLES.sales, "order", "customerId"), q(TABLES.purchase, "order", "vendorId")]);
    return [
      ...openInvoices(invoices).slice(0, 15).map((i) => `Unpaid invoice ${i.number}: ${inr(i.balance)}, due ${i.dueDate}`),
      ...orders.filter((o) => ["confirmed", "partially_delivered"].includes(o.status)).slice(0, 10).map((o) => `Sales order ${o.number}: promised ${o.deliveryDate}, delivered ${(o.lines as Json[]).reduce((a, l) => a + (l.delivered ?? 0), 0)} of ${(o.lines as Json[]).reduce((a, l) => a + l.qty, 0)}`),
      ...pos.filter((o) => ["approved", "partially_received"].includes(o.status)).slice(0, 10).map((o) => `Our purchase order ${o.number} to them: expected ${o.expectedDate}, received ${(o.lines as Json[]).reduce((a, l) => a + (l.received ?? 0), 0)} of ${(o.lines as Json[]).reduce((a, l) => a + l.qty, 0)}`),
    ].join("\n");
  }

  private async addLines(tenantId: string, callId: string, lines: { from: string; text: string }[], patch: Json = {}) {
    return withAiLock(this.database.pool, tenantId, async (client) => {
      const c = await getAi(client, tenantId, "call", callId, true);
      if (!c) throw new BadRequestException("Call not found");
      const at = Math.max(0, Math.round((Date.parse(`${nowIst()}Z`) - Date.parse(`${c.startedAt}Z`)) / 1000));
      return putAi(client, tenantId, "call", { ...c, ...patch, transcript: [...c.transcript, ...lines.map((l) => ({ ...l, at, text: l.text.slice(0, 1500) }))] });
    });
  }

  private hangUp = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

  async answered(callId: string): Promise<string> {
    const found = await this.findCall(callId);
    if (!found || found.call.status !== "live") return this.hangUp;
    const { tenantId, call } = found;
    const [s, agent, tenant] = await Promise.all([settingsOf(this.database.pool, tenantId), getAi(this.database.pool, tenantId, "agent", call.agentId), this.tenant(tenantId)]);
    const greeting = (agent?.greeting || `Namaste, ${tenant.name} se baat kar rahe hain.`).replace(/\{contact\}/g, call.name).replace(/\{company\}/g, tenant.name);
    const text = s.announceAi ? `${greeting} ${s.defaultLanguage === "en" ? "I am an automated assistant." : "मैं एक ऑटोमेटेड असिस्टेंट हूँ।"}` : greeting;
    await this.addLines(tenantId, callId, [{ from: "agent", text }]);
    return this.speak(text, s, this.listen(callId, s));
  }

  async turn(callId: string, heard: string): Promise<string> {
    const found = await this.findCall(callId);
    if (!found || found.call.status !== "live") return this.hangUp;
    const { tenantId } = found;
    const s = await settingsOf(this.database.pool, tenantId);
    const en = s.defaultLanguage === "en";
    const text = heard.trim();
    if (!text) {
      if ((found.call.silences ?? 0) >= 1) return this.speak(en ? "I cannot hear you. We will call again. Thank you." : "आवाज़ नहीं आ रही है। हम फिर कॉल करेंगे। धन्यवाद।", s, "<Hangup/>");
      await this.addLines(tenantId, callId, [], { silences: 1 });
      return this.speak(en ? "Sorry, could you say that again?" : "माफ़ कीजिए, क्या आप फिर से कह सकते हैं?", s, this.listen(callId, s));
    }
    const call = await this.addLines(tenantId, callId, [{ from: "customer", text }], { silences: 0 });
    const [agent, tenant, facts] = await Promise.all([getAi(this.database.pool, tenantId, "agent", call.agentId), this.tenant(tenantId), this.facts(tenantId, call)]);
    const transfer = e164(s.escalationPhone);
    try {
      if (call.transcript.length > MAX_TURNS * 2) throw new Error("The call is too long");
      const t = await this.claude.nextTurn({ company: tenant.name, agent: agent ?? { name: "Assistant", instructions: "Help politely." }, settings: s, person: call.name, facts, transcript: call.transcript, today: todayIst() });
      await this.addLines(tenantId, callId, [{ from: "agent", text: t.say }], t.transfer ? { transferred: true } : {});
      if (t.transfer && transfer) return this.speak(t.say, s, `<Dial>${xml(transfer)}</Dial>`);
      return this.speak(t.say, s, t.end_call || t.transfer ? "<Hangup/>" : this.listen(callId, s));
    } catch (error) {
      this.log.error(error instanceof Error ? error.message : String(error));
      const sorry = en ? "Sorry, there is a problem. A person from our team will call you back." : "माफ़ कीजिए, कुछ दिक्कत है। हमारी टीम से कोई आपको वापस कॉल करेगा।";
      await this.addLines(tenantId, callId, [{ from: "agent", text: sorry }], { needsCallback: true });
      return this.speak(sorry, s, transfer ? `<Dial>${xml(transfer)}</Dial>` : "<Hangup/>");
    }
  }

  /** Someone rang one of our numbers. */
  async incoming(to: string, from: string, sid = ""): Promise<string> {
    const number = e164(to);
    const rows = await this.database.pool.query("SELECT tenant_id, payload FROM tenant_ai_records WHERE kind = 'settings'");
    for (const { tenant_id: tenantId, payload } of rows.rows) {
      const line = (payload.numbers as Json[] | undefined)?.find((n) => n.direction === "inbound" && e164(n.number) === number);
      if (!line) continue;
      const agent = await getAi(this.database.pool, tenantId, "agent", line.agentId);
      const tenant = await this.tenant(tenantId);
      if (agent?.status !== "live" || agent.kind !== "voice_inbound" || !tenant.features.includes("ai.import") || ["suspended", "offboarding"].includes(tenant.status)) return this.hangUp;
      const phone = e164(from);
      const call: Json = {
        id: newId("call"), sid, agentId: agent.id, direction: "inbound", name: phone || "Unknown caller", phone, startedAt: nowIst(), durationSec: 0, status: "live", outcome: "info_given", sentiment: "neutral",
        language: payload.defaultLanguage ?? "hinglish", summary: "Call in progress.", transcript: [], extracted: [], actions: [], costInr: 0,
      };
      await putAi(this.database.pool, tenantId, "call", call);
      return this.answered(call.id);
    }
    return this.hangUp;
  }

  async finishedBySid(sid: string, seconds: number) {
    const r = await this.database.pool.query("SELECT id FROM tenant_ai_records WHERE kind = 'call' AND payload->>'sid' = $1", [sid]);
    if (r.rows[0]) await this.finished(r.rows[0].id, "completed", seconds);
  }

  /** The call is over: write it up and pass on what came out of it. Safe to call more than once. */
  async finished(callId: string, twilioStatus: string, seconds: number) {
    const found = await this.findCall(callId);
    if (!found) return;
    const { tenantId } = found;
    const spoke = (c: Json) => (c.transcript as Json[]).some((t) => t.from === "customer");
    const call = await withAiLock(this.database.pool, tenantId, async (client) => {
      const c = await getAi(client, tenantId, "call", callId, true);
      if (!c || c.status !== "live") return null;
      const answered = twilioStatus === "completed" && spoke(c);
      return putAi(client, tenantId, "call", {
        ...c, durationSec: Math.max(0, Math.round(seconds) || 0), status: c.transferred ? "transferred" : answered ? "completed" : twilioStatus === "failed" ? "failed" : "missed", outcome: answered ? "info_given" : "no_answer",
        summary: answered ? "Writing the summary…" : twilioStatus === "failed" ? "The call could not be connected." : "No answer.",
      });
    });
    if (!call) return;
    let result = call.summary as string;
    if (spoke(call)) {
      const [tenant, agent] = await Promise.all([this.tenant(tenantId), getAi(this.database.pool, tenantId, "agent", call.agentId)]);
      const o = await this.claude.callOutcome({ company: tenant.name, agentName: agent?.name ?? "Agent", transcript: call.transcript, today: todayIst() }).catch((e) => { this.log.error(e.message); return null; });
      result = o?.summary ?? "The summary could not be written. Read the transcript.";
      const actions: Json[] = [];
      const extracted = [...call.extracted, ...(o?.facts ?? []).slice(0, 12)];
      if (o && /^\d{4}-\d{2}-\d{2}$/.test(o.promised_date)) extracted.push({ label: "Promised date", value: o.promised_date });
      if (o?.enquiry?.product) {
        const e = o.enquiry;
        const n = (await listAi(this.database.pool, tenantId, "enquiry", 5000)).length + 1;
        const enquiry = { id: `enq_${callId}`, number: `ENQ-${todayIst().slice(0, 4)}-${String(n).padStart(4, "0")}`, source: "call", callId, company: e.company || call.name, contact: e.contact, phone: call.phone, city: e.city, product: e.product, spec: e.spec, qty: Math.max(0, e.qty), uom: e.uom || "nos", requiredBy: /^\d{4}-\d{2}-\d{2}$/.test(e.required_by) ? e.required_by : "", status: "new", score: 50, aiNote: o.summary, estValue: 0, assignedTo: "", createdAt: nowIst() };
        await putAi(this.database.pool, tenantId, "enquiry", enquiry);
        actions.push({ label: `Enquiry ${enquiry.number} created`, href: "/ai/enquiries", status: "done" });
      }
      await putAi(this.database.pool, tenantId, "call", { ...call, summary: result, outcome: call.transferred ? "escalated" : call.needsCallback ? "callback" : o?.outcome ?? "info_given", sentiment: o?.sentiment ?? "neutral", extracted, actions });
    }
    if (call.campaignId) await withAiLock(this.database.pool, tenantId, async (client) => {
      const c = await getAi(client, tenantId, "campaign", call.campaignId, true);
      if (!c) return;
      const targets = (c.targets as Json[]).map((t) => (t.id === call.targetId ? { ...t, status: spoke(call) ? "done" : call.status === "failed" ? "failed" : "no_answer", result: result.slice(0, 300), callId } : t));
      const open = targets.some((t) => ["queued", "calling"].includes(t.status) || (t.status === "no_answer" && t.attempts < c.maxAttempts));
      await putAi(client, tenantId, "campaign", { ...c, targets, status: c.status === "running" && !open ? "completed" : c.status });
    });
  }

  /** Once a minute: daily automations, running campaigns, and old transcripts. */
  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const tenants = await this.database.pool.query("SELECT DISTINCT r.tenant_id FROM tenant_ai_records r JOIN platform_tenants t ON t.id = r.tenant_id WHERE t.payload->>'status' NOT IN ('suspended', 'offboarding')");
      for (const { tenant_id: id } of tenants.rows) {
        try {
          await this.tenantTick(id);
        } catch (error) {
          this.log.error(`${id}: ${error instanceof Error ? error.message : error}`);
        }
      }
    } catch (error) {
      this.log.error(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }

  private async tenantTick(id: string) {
    const tenant = await this.tenant(id);
    if (!tenant.features.includes("ai.import")) return;
    const now = nowIst();
    if (now.slice(11, 13) >= "07") for (const a of await listAi(this.database.pool, id, "automation")) {
      if (a.enabled && a.engine && !String(a.lastRunAt ?? "").startsWith(now.slice(0, 10))) await runAutomation(this.database, tenant, a.id);
    }
    if (this.connected) for (const c of await listAi(this.database.pool, id, "campaign")) if (["running", "scheduled"].includes(c.status) && c.startAt <= now) await this.campaignStep(id, c.id, now);
    const s = await settingsOf(this.database.pool, id);
    await this.database.pool.query("DELETE FROM tenant_ai_records WHERE tenant_id = $1 AND kind = 'call' AND created_at < now() - make_interval(days => $2)", [id, Math.max(7, Number(s.retentionDays) || 90)]);
  }

  private async campaignStep(tenantId: string, campaignId: string, now: string) {
    const time = now.slice(11, 16);
    const next = await withAiLock(this.database.pool, tenantId, async (client) => {
      const c = await getAi(client, tenantId, "campaign", campaignId, true);
      if (!c || !["running", "scheduled"].includes(c.status) || time < c.window.from || time >= c.window.to) return null;
      const wait = new Date(Date.parse(`${now}Z`) - 2 * 36e5).toISOString().slice(0, 19);
      const stuck = new Date(Date.parse(`${now}Z`) - 36e5).toISOString().slice(0, 19);
      const t = (c.targets as Json[]).find((x) => x.status === "queued" || (x.status === "no_answer" && x.attempts < c.maxAttempts && (x.triedAt ?? "") < wait) || (x.status === "calling" && (x.triedAt ?? "") < stuck));
      if (!t) return null;
      await putAi(client, tenantId, "campaign", { ...c, status: "running", targets: c.targets.map((x: Json) => (x.id === t.id ? { ...x, status: "calling", attempts: x.attempts + 1, triedAt: now } : x)) });
      return { c, t };
    });
    if (!next) return;
    const { c, t } = next;
    await this.place(tenantId, c.agentId, { partyId: t.partyId, name: t.name, company: t.company, phone: t.phone, campaignId, targetId: t.id, ref: t.ref }).catch(async (error) => {
      const message = error instanceof Error ? error.message : "Could not call";
      // A limit or closed hours is not this person's fault: put them back in the queue.
      const later = /Outside calling hours|same time|minutes are used up/.test(message);
      await withAiLock(this.database.pool, tenantId, async (client) => {
        const cur = await getAi(client, tenantId, "campaign", campaignId, true);
        if (cur) await putAi(client, tenantId, "campaign", { ...cur, targets: cur.targets.map((x: Json) => (x.id === t.id ? { ...x, status: later ? t.status === "calling" ? "queued" : t.status : "failed", attempts: later ? t.attempts : t.attempts + 1, result: later ? t.result : message } : x)) });
      });
    });
  }
}
