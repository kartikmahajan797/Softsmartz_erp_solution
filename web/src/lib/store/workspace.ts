"use client";

import { create } from "zustand";
import { toast } from "sonner";
import { company } from "@/lib/data/masters";
import { type DocTemplate, useAdmin } from "@/lib/store/admin";
import { useApp } from "@/lib/store/app";
import { type ApprovalRule, type CompanyProfile, useSettings } from "@/lib/store/settings";
import { tenantApi } from "@/lib/tenant-sync";

/*
 * Keeps a signed-in company's settings (approval rules, document templates, notifications, company
 * profile) in step with the server. The settings pages keep editing useSettings / useAdmin; changes
 * made there are saved from here.
 */

type Key = "approval_rules" | "templates" | "notifications" | "company";
type Saved = Partial<Record<Key, Record<string, unknown>>>;

export const useWorkspace = create<{ mode: "demo" | "api" }>()(() => ({ mode: "demo" }));

const snapshot = (): Record<Key, Record<string, unknown>> => {
  const s = useSettings.getState();
  const a = useAdmin.getState();
  return {
    approval_rules: { rules: s.rules },
    company: { ...s.profile },
    templates: { templates: a.templates },
    notifications: { events: a.events, reminders: a.reminders, reminderEnabled: a.reminderEnabled, digestTime: a.digestTime, quietHours: a.quietHours },
  };
};

const demoSettings = { rules: useSettings.getState().rules, profile: useSettings.getState().profile };
const { templates, events, reminders, reminderEnabled, digestTime, quietHours } = useAdmin.getState();
const demoAdmin = { templates, events, reminders, reminderEnabled, digestTime, quietHours };

/** What the server holds, to tell a real edit from a load. */
let saved: Record<Key, string> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const mark = () => {
  saved = Object.fromEntries(Object.entries(snapshot()).map(([k, v]) => [k, JSON.stringify(v)])) as Record<Key, string>;
};

async function push() {
  if (useWorkspace.getState().mode !== "api" || !saved) return;
  for (const [key, payload] of Object.entries(snapshot()) as [Key, Record<string, unknown>][]) {
    const text = JSON.stringify(payload);
    if (saved[key] === text) continue;
    try {
      await tenantApi("workspace", `/settings/${key}`, "PUT", { payload });
      if (saved) saved[key] = text;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the settings");
      void loadWorkspace().catch(() => undefined);
      return;
    }
  }
}
const changed = () => {
  if (useWorkspace.getState().mode !== "api") return;
  clearTimeout(timer);
  timer = setTimeout(() => void push(), 300);
};
useSettings.subscribe(changed);
useAdmin.subscribe(changed);

/** Starting profile for a company that has not filled it in: what we know, and blanks rather than sample details. */
const blankProfile = (): CompanyProfile => ({
  ...demoSettings.profile, legalName: company.name, tradeName: company.shortName, gstin: company.gstin, pan: company.gstin.slice(2, 12), address: "",
  state: company.state, stateCode: company.stateCode, turnoverBand: company.turnoverBand, einvoiceApplicable: company.turnoverBand !== "Up to ₹5 Cr",
  email: "", phone: "", bankName: "", bankAccount: "", ifsc: "", invoiceFooter: "",
});

export async function loadWorkspace() {
  // An edit still waiting to be saved wins over what the server has.
  if (saved && useWorkspace.getState().mode === "api" && Object.entries(snapshot()).some(([k, v]) => saved![k as Key] !== JSON.stringify(v))) return;
  const tenant = useApp.getState().session?.tenant.id;
  const data = await tenantApi<Saved>("workspace", "/settings");
  if (!tenant || useApp.getState().session?.tenant.id !== tenant) return;
  const n = data.notifications as Partial<typeof demoAdmin> | undefined;
  useWorkspace.setState({ mode: "demo" }); // no saving while the loaded values go in
  useSettings.setState({ rules: (data.approval_rules?.rules ?? []) as ApprovalRule[], profile: { ...blankProfile(), ...data.company } as CompanyProfile });
  useAdmin.setState({
    ...demoAdmin, reminderEnabled: false, ...n,
    templates: (data.templates?.templates as DocTemplate[] | undefined) ?? demoAdmin.templates.map((t) => ({ ...t, terms: "", updatedBy: "—" })),
  });
  mark();
  useWorkspace.setState({ mode: "api" });
}

export function resetWorkspace() {
  clearTimeout(timer);
  saved = null;
  useWorkspace.setState({ mode: "demo" });
  useSettings.setState(demoSettings);
  useAdmin.setState(demoAdmin);
}
