import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { carryOut, ENGINES, freeStock, runAutomation } from "./ai-automations";
import { type AiKind, DEFAULT_SETTINGS, getAi, inr, type Json, listAi, nowIst, putAi, settingsOf, todayIst, withAiLock } from "./ai-records";
import { ClaudeService } from "./claude.service";
import { Database } from "./database";
import { channels, openInvoices } from "./messages.service";
import { PhoneService } from "./phone.service";
import type { RequestWithCookies } from "./platform-guard";
import { writeAudit } from "./tenant-audit";
import { requireFeature, requireTenantUser, type TenantUserIdentity } from "./tenant-guard";
import { isNonNeg, isReq, isStr, TABLES } from "./tenant-records";

const READ_ROLES = ["owner", "manager", "accountant", "sales"];
const EDIT_ROLES = ["owner", "manager"];
const DECIDE_ROLES = ["owner", "manager", "accountant"];
const bad = (m: string): never => { throw new BadRequestException(m); };
const time = (v: unknown) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
const windowOk = (w: any) => w && time(w.from) && time(w.to) && w.from < w.to;
const digits = (n: unknown) => String(n ?? "").replace(/\D/g, "").slice(-10);

/** The AI module: agents, calls, enquiries, campaigns, automations, tasks, settings, and questions about the records. */
@Controller("v1/tenant/ai")
export class TenantAiController {
  constructor(private readonly database: Database, private readonly claude: ClaudeService, private readonly phone: PhoneService) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await this.user(request, READ_ROLES);
    const list = (kind: AiKind) => listAi(this.database.pool, user.tenantId, kind);
    const [agents, calls, enquiries, campaigns, automations, tasks, settings] = await Promise.all([list("agent"), list("call"), list("enquiry"), list("campaign"), list("automation"), list("task"), settingsOf(this.database.pool, user.tenantId)]);
    const minutes = Math.ceil(calls.filter((c) => String(c.startedAt).startsWith(todayIst().slice(0, 7))).reduce((a, c) => a + (c.durationSec ?? 0), 0) / 60);
    const hide = settings.maskPhoneNumbers && user.role !== "owner";
    const mask = (r: Json) => (hide && r.phone ? { ...r, phone: `••••••${String(r.phone).slice(-4)}` } : r);
    return {
      connections: { claude: this.claude.connected, phone: this.phone.connected, whatsapp: channels().whatsapp },
      agents: agents.reverse(), automations: automations.reverse(), calls: calls.map(mask), enquiries: enquiries.map(mask), campaigns: campaigns.map((c) => ({ ...c, targets: c.targets.map(mask) })), tasks, settings: { ...settings, minutesUsed: minutes },
    };
  }

  @Put(":kind/:id")
  async save(@Req() request: RequestWithCookies, @Param("kind") kind: string, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await this.user(request, kind === "enquiry" ? READ_ROLES : EDIT_ROLES);
    const r = body?.record as Json;
    if (!["agent", "enquiry", "campaign", "automation", "settings"].includes(kind)) throw new NotFoundException();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !r || typeof r !== "object" || Array.isArray(r) || JSON.stringify(r).length > 200_000) bad("Invalid record");
    return withAiLock(this.database.pool, user.tenantId, async (client) => {
      const old = await getAi(client, user.tenantId, kind as AiKind, kind === "settings" ? "settings" : id, true);
      let next: Json = { ...r, id };
      if (kind === "agent") {
        if (!isReq(r.name, 80) || !["voice_inbound", "voice_outbound", "automation"].includes(r.kind) || !["live", "paused", "draft"].includes(r.status)) bad("Invalid agent");
        if (!isStr(r.instructions, 8000) || !isStr(r.persona, 2000) || (r.greeting !== undefined && !isStr(r.greeting, 500)) || !Array.isArray(r.tools) || !Array.isArray(r.languages)) bad("Invalid agent details");
        if (r.guardrails?.callingHours && !windowOk(r.guardrails.callingHours)) bad("Calling hours must start before they end");
      } else if (kind === "enquiry") {
        if (!["new", "qualified", "quoted", "won", "lost"].includes(r.status) || !isStr(r.company, 200) || !isStr(r.product, 300) || !isNonNeg(r.qty)) bad("Invalid enquiry");
        // A masked number must not overwrite the real one.
        if (old && String(r.phone).startsWith("••")) next.phone = old.phone;
        if (!old) next.number = `ENQ-${todayIst().slice(0, 4)}-${String((await listAi(client, user.tenantId, "enquiry", 5000)).length + 1).padStart(4, "0")}`;
      } else if (kind === "campaign") {
        if (!["running", "scheduled", "paused", "completed", "draft"].includes(r.status)) bad("Invalid campaign");
        // Progress is written by the server, so an existing campaign only takes a new status.
        if (old) next = { ...old, status: r.status };
        else {
          if (!isReq(r.name, 120) || !windowOk(r.window) || !isNonNeg(r.maxAttempts) || r.maxAttempts < 1 || r.maxAttempts > 5) bad("Invalid campaign details");
          if (!Array.isArray(r.targets) || !r.targets.length || r.targets.length > 500 || !r.targets.every((t: Json) => isReq(t?.id, 64) && isReq(t.name, 200) && isStr(t.phone, 30))) bad("Add at least one contact");
          next.targets = r.targets.map((t: Json) => ({ ...t, status: "queued", attempts: 0, result: undefined, callId: undefined }));
        }
      } else if (kind === "automation") {
        if (!isReq(r.name, 120) || !ENGINES.includes(r.engine) || typeof r.enabled !== "boolean" || !["none", "always", "above_threshold"].includes(r.approval) || (r.threshold !== undefined && !isNonNeg(r.threshold))) bad("This automation is not available yet");
        next = { ...next, runsToday: old?.runsToday ?? 0, runsWeek: old?.runsWeek ?? 0, successRate: old?.successRate ?? 0, lastRunAt: old?.lastRunAt ?? "" };
      } else {
        next = { ...DEFAULT_SETTINGS, ...r, id: "settings", minutesUsed: 0, spent: 0 };
        if (!windowOk(next.callingWindow) || !Array.isArray(next.callingDays) || !isNonNeg(next.monthlyMinutes) || !isNonNeg(next.maxConcurrentCalls) || next.maxConcurrentCalls > 10 || !isNonNeg(next.retentionDays)) bad("Invalid settings");
        if (!Array.isArray(next.numbers) || next.numbers.length > 20 || !next.numbers.every((n: Json) => digits(n?.number).length === 10 && ["inbound", "outbound"].includes(n.direction))) bad("Check the phone numbers");
        // One provider account serves every company, so a number may belong to only one of them.
        const others = await client.query("SELECT payload->'numbers' AS n FROM tenant_ai_records WHERE kind = 'settings' AND tenant_id <> $1", [user.tenantId]);
        const taken = new Set(others.rows.flatMap((x) => (x.n ?? []) as Json[]).map((n) => digits(n.number)));
        if (next.numbers.some((n: Json) => taken.has(digits(n.number)))) throw new ConflictException("One of these numbers is already used by another company");
      }
      if (JSON.stringify(old) === JSON.stringify(next)) return next;
      await putAi(client, user.tenantId, kind as AiKind, next);
      if (kind !== "enquiry") await writeAudit(client, user, { module: "AI", action: old ? "update" : "create", summary: `${kind === "settings" ? "AI settings" : `AI ${kind} ${next.name}`} ${old ? "changed" : "created"}${old && old.status !== next.status && next.status ? ` · now ${next.status}` : ""}` });
      return next;
    });
  }

  @Post("tasks/:id/decide")
  @HttpCode(200)
  async decide(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { approve?: unknown; comment?: unknown }) {
    const user = await this.user(request, DECIDE_ROLES);
    const task = await getAi(this.database.pool, user.tenantId, "task", id);
    if (!task) throw new NotFoundException("Task not found");
    if (task.status !== "pending_approval") throw new ConflictException("This task is already decided");
    const approve = body?.approve === true;
    const comment = typeof body?.comment === "string" ? body.comment.trim().slice(0, 500) : "";
    if (!approve && !comment) bad("Add a reason to reject");
    const done = approve ? await carryOut(this.database, user, task, await this.company(user.tenantId)) : {};
    return withAiLock(this.database.pool, user.tenantId, async (client) => {
      const now = { ...((await getAi(client, user.tenantId, "task", id, true)) ?? task), ...done, status: approve ? "approved" : "rejected", decidedBy: user.name, decidedAt: nowIst(), ...(comment ? { comment } : {}) };
      await putAi(client, user.tenantId, "task", now);
      await writeAudit(client, user, { module: "AI", action: approve ? "approve" : "reject", doc: task.docRef, summary: `${task.title}${comment ? ` · ${comment}` : ""}` });
      return now;
    });
  }

  @Post("automations/:id/run")
  @HttpCode(200)
  async run(@Req() request: RequestWithCookies, @Param("id") id: string) {
    const user = await this.user(request, EDIT_ROLES);
    return runAutomation(this.database, { id: user.tenantId, status: user.tenantStatus, features: user.features }, id);
  }

  @Post("calls")
  @HttpCode(200)
  async call(@Req() request: RequestWithCookies, @Body() body: Json) {
    const user = await this.user(request, READ_ROLES);
    if (!isReq(body?.agentId, 64)) bad("Choose an agent");
    // Only people already in the books can be called, so this cannot be used to dial strangers.
    const party = isReq(body.partyId, 64) ? await this.party(user.tenantId, body.partyId) : undefined;
    const earlier = !party && isReq(body.callId, 64) ? await getAi(this.database.pool, user.tenantId, "call", body.callId) : undefined;
    if (!party && !earlier) bad("Choose a customer or vendor to call");
    return this.phone.place(user.tenantId, body.agentId, party ? { partyId: party.id, name: party.contact || party.name, company: party.name, phone: party.phone } : { partyId: earlier!.partyId, name: earlier!.name, company: earlier!.company, phone: earlier!.phone });
  }

  /** Try an agent by typing instead of phoning. Uses no customer data. */
  @Post("agents/:id/test")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async test(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { transcript?: unknown }) {
    const user = await this.user(request, READ_ROLES);
    const agent = await getAi(this.database.pool, user.tenantId, "agent", id);
    if (!agent) throw new NotFoundException("Agent not found");
    const t = body?.transcript;
    if (!Array.isArray(t) || t.length > 60 || !t.every((x) => ["agent", "customer"].includes(x?.from) && isReq(x.text, 1500))) bad("Invalid conversation");
    return this.claude.nextTurn({ company: await this.company(user.tenantId), agent, settings: await settingsOf(this.database.pool, user.tenantId), person: "a member of staff testing you", facts: "", transcript: t as { from: string; text: string }[], today: todayIst() });
  }

  @Post("ask")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async ask(@Req() request: RequestWithCookies, @Body() body: { question?: unknown }) {
    const user = await this.user(request, READ_ROLES);
    if (!isReq(body?.question, 1000)) bad("Type a question");
    return this.claude.ask({ company: await this.company(user.tenantId), question: String(body.question).trim(), data: await this.snapshot(user), today: todayIst() });
  }

  /** The records a question can be answered from, limited to what the person's role may see. */
  private async snapshot(user: TenantUserIdentity) {
    const q = async (table: string, kind: string) => (await this.database.pool.query(`SELECT payload FROM ${table} WHERE tenant_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 400`, [user.tenantId, kind])).rows.map((r) => r.payload as Json);
    const money = user.role !== "sales";
    const [customers, orders, vendors, pos, items, invoices, wos, free] = await Promise.all([
      q(TABLES.sales, "customer"), q(TABLES.sales, "order"), q(TABLES.purchase, "vendor"), q(TABLES.purchase, "order"), q(TABLES.inventory, "item"), money ? q(TABLES.finance, "invoice") : [], q("tenant_manufacturing_records", "work_order"), freeStock(this.database.pool, user.tenantId),
    ]);
    const name = (list: Json[], id: string) => list.find((x) => x.id === id)?.name ?? "?";
    const qty = (o: Json, k: string) => (o.lines as Json[]).reduce((a, l) => a + (l[k] ?? 0), 0);
    const lines = (o: Json) => (o.lines as Json[]).map((l) => `${name(items, l.itemId)} x${l.qty} @${l.rate}`).join("; ");
    const balance = new Map(openInvoices(invoices).map((i) => [i.number, i.balance]));
    const sections: [string, string[]][] = [
      ["Sales orders", orders.map((o) => `${o.number} | ${name(customers, o.customerId)} | ${o.date} | due ${o.deliveryDate} | ${o.status} | delivered ${qty(o, "delivered")}/${qty(o, "qty")} | ${lines(o)}`)],
      ["Purchase orders", pos.map((o) => `${o.number} | ${name(vendors, o.vendorId)} | ${o.date} | expected ${o.expectedDate} | ${o.status} | received ${qty(o, "received")}/${qty(o, "qty")} | ${lines(o)}`)],
      ["Stock (free after confirmed orders)", items.map((i) => `${i.code} | ${i.name} | ${Math.round((free.get(i.id) ?? 0) * 100) / 100} ${i.uom} | reorder at ${i.reorderLevel}`)],
      ["Work orders", wos.map((w) => `${w.number} | ${name(items, w.itemId)} | ${w.status} | made ${w.produced}/${w.qty} | rejected ${w.rejected} | finish by ${w.plannedEnd}`)],
      ...(money ? [["Invoices", invoices.map((i) => `${i.number} | ${name(customers, i.customerId)} | ${i.date} | due ${i.dueDate} | ${i.status} | unpaid ${inr(balance.get(i.number) ?? 0)}`)] as [string, string[]]] : []),
    ];
    return sections.map(([title, rows]) => `## ${title}\n${rows.join("\n") || "None"}${rows.length >= 400 ? "\n(Only the latest 400 are listed.)" : ""}`).join("\n\n");
  }

  private async party(tenantId: string, id: string): Promise<Json | undefined> {
    const r = await this.database.pool.query(`SELECT payload FROM ${TABLES.sales} WHERE tenant_id = $1 AND kind = 'customer' AND id = $2 UNION ALL SELECT payload FROM ${TABLES.purchase} WHERE tenant_id = $1 AND kind = 'vendor' AND id = $2`, [tenantId, id]);
    return r.rows[0]?.payload;
  }
  private async company(tenantId: string) {
    return String((await this.database.pool.query("SELECT payload->>'name' AS n FROM platform_tenants WHERE id = $1", [tenantId])).rows[0]?.n ?? "the company");
  }
  private async user(request: RequestWithCookies, roles: string[]) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "ai.import");
    if (!roles.includes(user.role)) throw new ForbiddenException("Your role cannot do this");
    if (request.method !== "GET" && ["suspended", "offboarding"].includes(user.tenantStatus)) throw new ForbiddenException("This workspace is read-only");
    return user;
  }
}
