import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthService } from "./auth.service";
import { Database } from "./database";
import { assertStrongPassword, hashPassword } from "./passwords";

type RequestWithCookies = FastifyRequest & { cookies?: Record<string, string> };

interface TenantInput {
  name: string;
  shortName: string;
  gstin: string;
  city: string;
  state: string;
  turnoverBand: string;
  template: "cnc_job_shop" | "fabrication" | "plastics" | "auto_components" | "blank";
  plan: "starter" | "growth" | "pro";
  cycle: "monthly" | "annual";
  owner: { name: string; email: string; phone: string };
  onboardingManager: string;
  onboardingFee: number;
  goLiveTarget: string;
  sandbox: boolean;
  notes?: string;
  /** Optional initial password for the tenant super admin (owner). */
  ownerPassword?: string;
}

const checklistLabels = [
  ["invite", "Owner invite accepted & 2FA on"],
  ["company", "Company, GSTIN & FY confirmed"],
  ["template", "Industry template applied"],
  ["masters", "Items, parties & BOMs imported"],
  ["opening", "Opening stock & AR/AP loaded"],
  ["gsp", "GSP connected (e-invoice / e-way)"],
  ["terminals", "Shop-floor terminals registered"],
  ["training", "Operators & office users trained"],
  ["golive", "First invoice posted (go-live)"],
] as const;

function validTenantInput(value: TenantInput) {
  return Boolean(
    value &&
      typeof value.name === "string" && value.name.trim() &&
      typeof value.shortName === "string" && value.shortName.trim() &&
      /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value.gstin) &&
      typeof value.city === "string" && value.city.trim() &&
      typeof value.state === "string" && value.state.trim() &&
      typeof value.turnoverBand === "string" &&
      ["cnc_job_shop", "fabrication", "plastics", "auto_components", "blank"].includes(value.template) &&
      ["starter", "growth", "pro"].includes(value.plan) &&
      ["monthly", "annual"].includes(value.cycle) &&
      value.owner && typeof value.owner.name === "string" && value.owner.name.trim() &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.owner.email) &&
      typeof value.owner.phone === "string" && value.owner.phone.trim() &&
      typeof value.onboardingManager === "string" && value.onboardingManager.trim() &&
      Number.isFinite(value.onboardingFee) && value.onboardingFee >= 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.goLiveTarget) &&
      typeof value.sandbox === "boolean" &&
      (value.notes === undefined || typeof value.notes === "string"),
  );
}

@Controller("v1/platform/tenants")
export class PlatformTenantsController {
  constructor(
    private readonly auth: AuthService,
    private readonly database: Database,
  ) {}

  @Get()
  async list(@Req() request: RequestWithCookies) {
    await this.requireAdmin(request);
    const result = await this.database.pool.query(
      "SELECT payload FROM platform_tenants ORDER BY created_at DESC",
    );
    return result.rows.map((row) => row.payload);
  }

  @Post()
  async create(@Req() request: RequestWithCookies, @Body() body: TenantInput) {
    const staff = await this.requireAdmin(request);
    if (!validTenantInput(body)) throw new BadRequestException("Tenant details are invalid");
    const ownerPassword = body.ownerPassword ? body.ownerPassword : null;
    if (ownerPassword !== null) assertStrongPassword(ownerPassword);
    const ownerHash = ownerPassword ? await hashPassword(ownerPassword) : null;

    const local = new Date();
    const today = new Date(local.getTime() - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const code = body.shortName.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
    const tenant = {
      id: `t_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      code: code || `T${Date.now()}`,
      name: body.name.trim(),
      shortName: body.shortName.trim(),
      gstin: body.gstin,
      city: body.city.trim(),
      state: body.state.trim(),
      turnoverBand: body.turnoverBand,
      template: body.template,
      plan: body.plan,
      cycle: body.cycle,
      status: "trial",
      stage: "provisioning",
      owner: { name: body.owner.name.trim(), email: body.owner.email.trim(), phone: body.owner.phone.trim() },
      inviteStatus: "pending",
      onboardingManager: body.onboardingManager.trim(),
      onboardingFee: body.onboardingFee,
      signedOn: today,
      goLiveTarget: body.goLiveTarget,
      region: "ap-south-1",
      overrides: {},
      usage: { users: 0, terminals: 0, whatsapp: 0, storageGb: 0, invoicesMtd: 0, productionEventsMtd: 0 },
      checklist: checklistLabels.map(([key, label]) => ({ key, label, done: false })),
      users: [],
      health: "healthy",
      lastActive: "",
      notes: `${body.notes?.trim() ?? ""}${body.sandbox ? " Training sandbox provisioned alongside production tenant." : ""}`.trim(),
    };

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO platform_tenants (id, code, gstin, payload)
         VALUES ($1, $2, $3, $4::jsonb)`,
        [tenant.id, tenant.code, tenant.gstin, JSON.stringify(tenant)],
      );
      await client.query(
        `INSERT INTO platform_audit (staff_id, tenant_id, action, detail)
         VALUES ($1, $2, 'tenant.create', $3)`,
        [staff.id, tenant.id, `Provisioned ${tenant.name} · ${tenant.plan} plan`],
      );
      // The owner is the tenant's super admin account.
      await client.query(
        `INSERT INTO tenant_users (id, tenant_id, name, email, role, password_hash, status, password_set_at)
         VALUES ($1, $2, $3, $4, 'owner', $5, $6, $7)`,
        [`tu_${randomUUID().replace(/-/g, "").slice(0, 12)}`, tenant.id, tenant.owner.name, tenant.owner.email.toLowerCase(),
          ownerHash, ownerHash ? "active" : "invited", ownerHash ? new Date() : null],
      );
      await client.query(
        `INSERT INTO platform_audit (staff_id, tenant_id, action, detail)
         VALUES (NULL, $1, 'tenant.invite.sent', $2)`,
        [tenant.id, `Owner invite emailed to ${tenant.owner.email}`],
      );
      if (tenant.onboardingFee > 0) {
        const seq = await client.query("SELECT nextval('platform_invoice_number_seq') AS n");
        const d = new Date();
        const fy = d.getMonth() >= 3 ? d.getFullYear() % 100 : (d.getFullYear() % 100) - 1;
        const invoice = {
          id: `si_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          number: `FE/SUB/${String(fy).padStart(2, "0")}-${String((fy + 1) % 100).padStart(2, "0")}/${String(seq.rows[0].n).padStart(4, "0")}`,
          tenantId: tenant.id, date: today, dueDate: today, period: "Onboarding", description: "Onboarding package",
          amount: tenant.onboardingFee, gst: Math.round(tenant.onboardingFee * 18) / 100, status: "draft",
        };
        await client.query(
          "INSERT INTO platform_invoices (id, tenant_id, number, payload) VALUES ($1, $2, $3, $4::jsonb)",
          [invoice.id, tenant.id, invoice.number, JSON.stringify(invoice)],
        );
      }
      await client.query("COMMIT");
      return tenant;
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new ConflictException("A tenant with this GSTIN, tenant code or owner email already exists");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async requireAdmin(request: RequestWithCookies) {
    const token = request.cookies?.factoryerp_platform_session;
    if (!token) throw new UnauthorizedException();
    const identity = await this.auth.getIdentity(token);
    if (!identity || identity.role !== "super_admin") throw new UnauthorizedException();
    return identity;
  }
}
