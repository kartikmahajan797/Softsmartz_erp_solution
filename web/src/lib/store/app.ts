"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useMemo } from "react";
import { moduleEnabled } from "@/lib/entitlements";
import { syncClock } from "@/lib/utils";

/** Roles from architecture §5.1. Switchable in the user menu to demo RBAC. */
export type RoleKey = "owner" | "manager" | "production" | "store" | "accountant" | "sales";

export interface RoleDef {
  key: RoleKey;
  label: string;
  user: string;
  initials: string;
  email: string;
  /** Modules (nav keys) visible to the role. */
  modules: string[];
  /** Field rule: can see cost, rate and margin fields (arch §5.2). */
  seesCost: boolean;
  /** Can approve documents. */
  approves: boolean;
}

export const ROLES: Record<RoleKey, RoleDef> = {
  owner: {
    key: "owner", label: "Owner / Admin", user: "Rajesh Agarwal", initials: "RA", email: "rajesh@shaktiprecision.in",
    modules: ["dashboard", "sales", "purchase", "inventory", "manufacturing", "jobwork", "hr", "finance", "reports", "ai", "approvals", "admin", "settings", "platform"],
    seesCost: true, approves: true,
  },
  manager: {
    key: "manager", label: "Plant manager", user: "Arjun Mehta", initials: "AM", email: "arjunmehta.shakti@gmail.com",
    modules: ["dashboard", "sales", "purchase", "inventory", "manufacturing", "jobwork", "hr", "reports", "ai", "approvals"],
    seesCost: true, approves: true,
  },
  production: {
    key: "production", label: "Production head", user: "Prakash Deshmukh", initials: "PD", email: "prakash@shaktiprecision.in",
    modules: ["dashboard", "manufacturing", "inventory", "purchase", "jobwork", "hr", "reports", "approvals"],
    seesCost: true, approves: true,
  },
  store: {
    key: "store", label: "Store keeper", user: "Santosh Kale", initials: "SK", email: "santosh@shaktiprecision.in",
    modules: ["dashboard", "inventory", "purchase", "jobwork", "manufacturing"],
    seesCost: false, approves: false,
  },
  accountant: {
    key: "accountant", label: "Accountant", user: "Meera Iyer", initials: "MI", email: "meera@shaktiprecision.in",
    modules: ["dashboard", "finance", "sales", "purchase", "jobwork", "hr", "reports", "ai", "approvals"],
    seesCost: true, approves: true,
  },
  sales: {
    key: "sales", label: "Sales & purchase", user: "Neha Kulkarni", initials: "NK", email: "neha@shaktiprecision.in",
    modules: ["dashboard", "sales", "purchase", "inventory", "reports", "ai"],
    seesCost: false, approves: false,
  },
};

/**
 * Sign-in accounts for the review build: email + password. Replace with the real
 * auth service when the API lands.
 */
export interface Account {
  email: string;
  password: string;
  role: RoleKey;
}

export const ACCOUNTS: Account[] = [
  { email: "rajesh@shaktiprecision.in", password: "Shakti@2026", role: "owner" },
  { email: "arjunmehta.shakti@gmail.com", password: "Arjun@2026", role: "manager" },
];

export const findAccount = (email: string) => ACCOUNTS.find((a) => a.email === email.trim().toLowerCase());

export interface Notification {
  id: string;
  title: string;
  body: string;
  at: string;
  kind: "approval" | "alert" | "info" | "success";
  href?: string;
  read: boolean;
}

/** A tenant user signed in through the API, with the modules super admin enabled for the tenant. */
export interface TenantSession {
  user: { id: string; name: string; email: string; role: RoleKey };
  tenant: { id: string; name: string; shortName: string; status: string; plan?: string; gstin?: string; state?: string; turnoverBand?: string; city?: string };
  features: string[];
}

interface AppState {
  role: RoleKey;
  signedIn: boolean;
  /** Set for API sign-ins; null for the demo accounts. */
  session: TenantSession | null;
  sidebarCollapsed: boolean;
  lang: "en" | "hi";
  notifications: Notification[];
  /** Alerts (lib/alerts.ts) this user has already opened. */
  readAlerts: string[];
  setRole: (r: RoleKey) => void;
  signIn: (r: RoleKey, session?: TenantSession | null) => void;
  setSession: (session: TenantSession) => void;
  signOut: () => void;
  toggleSidebar: () => void;
  setLang: (l: "en" | "hi") => void;
  markAllRead: () => void;
  markRead: (id: string) => void;
  pushNotification: (n: Omit<Notification, "id" | "read" | "at">) => void;
}

const seedNotifications: Notification[] = [
  { id: "n1", kind: "approval", title: "PO-2026-00187 needs approval", body: "Mahalaxmi Steel Traders · ₹4,21,260 exceeds your ₹2,00,000 limit", at: "2026-10-02T09:42:00", href: "/approvals", read: false },
  { id: "n2", kind: "alert", title: "e-Invoice failed for INV/26-27/0412", body: "GSP timeout after 3 attempts. Retrying in 10 min.", at: "2026-10-02T09:15:00", href: "/finance/einvoice", read: false },
  { id: "n3", kind: "alert", title: "VMC 01 is down", body: "Spindle alarm — maintenance called by Imran Shaikh", at: "2026-10-02T08:51:00", href: "/manufacturing/work-centres", read: false },
  { id: "n4", kind: "alert", title: "Challan JWC/26-27/0031 due in 18 days", body: "Annapurna Heat Treatment · 1-year return limit for inputs", at: "2026-10-02T07:00:00", href: "/jobwork/challans", read: true },
  { id: "n5", kind: "success", title: "Tally export completed", body: "214 vouchers for September 2026 ready to download", at: "2026-10-01T18:20:00", href: "/finance/tally", read: true },
];

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      role: "owner",
      signedIn: false,
      session: null,
      sidebarCollapsed: false,
      lang: "en",
      notifications: seedNotifications,
      readAlerts: [],
      // An API session's role comes from the server; it cannot be switched locally.
      setRole: (role) => set((s) => (s.session ? {} : { role })),
      signIn: (role, session = null) => set({ role, session, signedIn: true }),
      setSession: (session) => set({ session, role: session.user.role in ROLES ? session.user.role : "owner" }),
      signOut: () => set({ signedIn: false, session: null }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setLang: (lang) => set({ lang }),
      markAllRead: () => set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),
      markRead: (id) => set((s) => ({ readAlerts: s.session ? [...new Set([...s.readAlerts, id])].slice(-500) : s.readAlerts, notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) })),
      pushNotification: (n) =>
        set((s) => ({
          notifications: [
            { ...n, id: `n${Date.now()}`, read: false, at: new Date().toISOString().slice(0, 19) },
            ...s.notifications,
          ],
        })),
    }),
    { name: "factory-erp-app", partialize: (s) => ({ role: s.role, signedIn: s.signedIn, session: s.session, sidebarCollapsed: s.sidebarCollapsed, lang: s.lang, readAlerts: s.readAlerts }) },
  ),
);

// A signed-in company works on the real date; demo sign-ins keep the sample data's date.
syncClock(!!useApp.getState().session);
useApp.subscribe((s) => syncClock(!!s.session));

/** Features enabled for the signed-in tenant, or null for demo sign-ins (no tenant limits). */
export const useFeatures = () => useApp((s) => s.session?.features ?? null);

/**
 * The signed-in user's role. For API sign-ins, modules are limited to what super admin enabled
 * for the tenant, and the name/email are the real user's.
 */
export function useRole(): RoleDef {
  const role = useApp((s) => s.role);
  const session = useApp((s) => s.session);
  return useMemo(() => {
    const base = ROLES[role];
    if (!session) return base;
    const name = session.user.name;
    return {
      ...base,
      user: name,
      email: session.user.email,
      initials: name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || base.initials,
      modules: base.modules.filter((m) => moduleEnabled(m, session.features)),
    };
  }, [role, session]);
}
