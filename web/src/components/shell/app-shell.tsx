"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Lock, ShieldAlert } from "lucide-react";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { AppLauncher, CommandPalette } from "./launcher";
import { type TenantSession, useApp, useFeatures, useRole } from "@/lib/store/app";
import { moduleEnabled, pageEnabled } from "@/lib/entitlements";
import { applyTenantCompany } from "@/lib/data/masters";
import { openOrderReservations, useSales } from "@/lib/store/sales";
import { useInventory } from "@/lib/store/inventory";
import { usePurchase } from "@/lib/store/purchase";
import { loadPurchaseModule, resetPurchaseDemo } from "@/lib/store/rfq";
import { useMfg } from "@/lib/store/manufacturing";
import { useJobwork } from "@/lib/store/jobwork";
import { useHr } from "@/lib/store/hr";
import { useFinance } from "@/lib/store/finance";
import { moduleForPath } from "@/lib/nav";
import { usePlatform } from "@/lib/store/platform";
import { Button } from "@/components/ui/button";
import { cn, formatDateTime, syncClock } from "@/lib/utils";
import { loadWorkspace, resetWorkspace, useWorkspace } from "@/lib/store/workspace";
import { useAi } from "@/lib/store/ai";

export function AppShell({ children }: { children: React.ReactNode }) {
  const collapsed = useApp((s) => s.sidebarCollapsed);
  const [launcher, setLauncher] = React.useState(false);
  const [search, setSearch] = React.useState(false);
  const [mobileNav, setMobileNav] = React.useState(false);
  const [hydrated, setHydrated] = React.useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const signedIn = useApp((s) => s.signedIn);
  const role = useRole();
  const features = useFeatures();
  const hasSession = useApp((s) => !!s.session);
  const tenantId = useApp((s) => s.session?.tenant.id);
  const salesOn = features === null || features.includes("core.erp");
  const jobworkOn = features === null || features.includes("jobwork");
  const hrOn = role.modules.includes("hr") && (features === null || features.includes("hr.people"));
  const aiOn = role.modules.includes("ai") && !!features?.includes("ai.import");
  const setSession = useApp((s) => s.setSession);
  const signOut = useApp((s) => s.signOut);
  const owner = moduleForPath(pathname);
  const aiLoaded = useAi((s) => s.mode === "api");
  const settingsLoaded = useWorkspace((s) => s.mode === "api");
  // Settings forms copy their values when they open, so they wait for the company's own.
  const waitForSettings = !!tenantId && ((pathname.startsWith("/settings") && !settingsLoaded) || (pathname.startsWith("/ai") && !aiLoaded));
  const allowed = (!owner || (role.modules.includes(owner.key) && moduleEnabled(owner.key, features))) && pageEnabled(pathname, features);

  // A tenant user works on their own company's records; demo sign-ins get the sample data.
  React.useEffect(() => {
    const tenant = useApp.getState().session?.tenant ?? null;
    applyTenantCompany(tenant);
    if (!tenantId) {
      resetWorkspace();
      if (useAi.getState().mode === "api") useAi.getState().resetToDemo();
      if (useSales.getState().mode === "api") useSales.getState().resetToDemo();
      if (usePurchase.getState().mode === "api") resetPurchaseDemo();
      if (useFinance.getState().mode === "api") useFinance.getState().resetToDemo();
      if (useInventory.getState().mode === "api") useInventory.getState().resetToDemo();
      if (useMfg.getState().mode === "api") useMfg.getState().resetToDemo();
      if (useJobwork.getState().mode === "api") useJobwork.getState().resetToDemo();
      if (useHr.getState().mode === "api") useHr.getState().resetToDemo();
      return;
    }
    if (!salesOn) {
      void loadWorkspace().catch(() => undefined);
      if (useMfg.getState().mode === "api") useMfg.getState().resetToDemo();
      if (useJobwork.getState().mode === "api") useJobwork.getState().resetToDemo();
      if (useHr.getState().mode === "api") useHr.getState().resetToDemo();
      return;
    }
    if (!jobworkOn && useJobwork.getState().mode === "api") useJobwork.getState().resetToDemo();
    if (!hrOn && useHr.getState().mode === "api") useHr.getState().resetToDemo();
    // Sales and purchase both need the "Sales, purchase & inventory" module.
    const load = () => {
      void loadWorkspace().catch(() => undefined);
      // Finance documents show customer, vendor and item names, so they load once those are in.
      void Promise.allSettled([useSales.getState().loadTenant(), loadPurchaseModule(), useInventory.getState().loadTenant()])
        .then(() => useFinance.getState().loadTenant())
        .catch(() => undefined);
      void useMfg.getState().loadTenant().catch(() => undefined);
      if (jobworkOn) void useJobwork.getState().loadTenant().catch(() => undefined);
      if (aiOn) void useAi.getState().loadTenant().catch(() => undefined);
      if (hrOn) void useHr.getState().loadTenant().catch(() => undefined);
    };
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [tenantId, salesOn, jobworkOn, hrOn, aiOn]);

  // Roll "today" over at midnight when a tab stays open.
  React.useEffect(() => {
    if (!hasSession) return;
    const timer = setInterval(() => syncClock(true), 60_000);
    return () => clearInterval(timer);
  }, [hasSession]);

  // Stock reserved for open sales orders follows those orders.
  React.useEffect(() => {
    const apply = () => useInventory.getState().setReservations(openOrderReservations(useSales.getState().orders));
    apply();
    return useSales.subscribe(apply);
  }, []);

  // Keep a tenant user's access in step with super admin: re-check on load and whenever the tab regains focus.
  React.useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/v1/tenant-auth/me");
        if (cancelled) return;
        if (response.status === 401) {
          signOut();
          router.replace("/login");
          return;
        }
        if (response.ok) setSession((await response.json()) as TenantSession);
      } catch {
        // Offline: keep the last known access.
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
    };
  }, [hasSession, setSession, signOut, router]);

  React.useEffect(() => setHydrated(true), []);
  React.useEffect(() => {
    if (hydrated && !signedIn) router.replace("/login");
  }, [hydrated, signedIn, router]);
  React.useEffect(() => setMobileNav(false), [pathname]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch((s) => !s);
      }
      if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setLauncher((s) => !s);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Wait for the saved session to load, and never flash the workspace to a signed-out visitor.
  if (!hydrated || !signedIn) return <div className="min-h-screen bg-surface" />;

  return (
    <div className="min-h-full">
      <a href="#main" className="sr-only z-50 rounded bg-primary-600 px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Sidebar mobileOpen={mobileNav} onClose={() => setMobileNav(false)} />
      <div
        className={cn(
          "flex min-h-screen flex-col transition-[padding] duration-200",
          hydrated && collapsed ? "lg:pl-[var(--sidebar-w-collapsed)]" : "lg:pl-[var(--sidebar-w)]",
        )}
      >
        {hydrated && <SupportSessionBanner />}
        <Header onOpenLauncher={() => setLauncher(true)} onOpenSearch={() => setSearch(true)} onOpenMobileNav={() => setMobileNav(true)} />
        <main id="main" className="flex flex-1 flex-col">
          {allowed ? (waitForSettings ? <p className="p-10 text-center text-sm text-ink-3">Loading…</p> : children) : <NoAccess module={owner?.label ?? "this page"} roleLabel={role.label} />}
        </main>
      </div>
      <AppLauncher open={launcher} onOpenChange={setLauncher} />
      <CommandPalette open={search} onOpenChange={setSearch} />
    </div>
  );
}

function NoAccess({ module, roleLabel }: { module: string; roleLabel: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-3 text-ink-3">
        <Lock className="size-5" />
      </span>
      <h1 className="mt-4 text-lg font-semibold">You don&apos;t have access to {module}</h1>
      <p className="mt-1 max-w-sm text-sm text-ink-3">
        Your role ({roleLabel}) or your company&apos;s plan doesn&apos;t include this. Ask the workspace owner if you need access.
      </p>
      <Link href="/dashboard" className="mt-5">
        <Button variant="primary">Go to dashboard</Button>
      </Link>
    </div>
  );
}

/** Shown while platform support is inside this tenant under a consented grant (arch G17). */
function SupportSessionBanner() {
  const router = useRouter();
  const imp = usePlatform((s) => s.impersonating);
  const tenant = usePlatform((s) => s.tenants.find((t) => t.id === s.impersonating?.tenantId));
  const end = usePlatform((s) => s.endImpersonation);
  if (!imp) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-[#fbbf24] px-4 py-1.5 text-sm text-[#3d2a00] sm:px-6">
      <ShieldAlert className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <strong>Support session</strong> — {imp.staff} (platform support) is viewing {tenant?.shortName ?? "this workspace"} with{" "}
        {imp.scope === "read_only" ? "read-only" : "configure"} access until {formatDateTime(imp.until)}. All actions are audited.
      </span>
      <Button
        size="sm"
        className="border-[#3d2a00]/30 bg-white/70 text-[#3d2a00] hover:bg-white"
        onClick={() => {
          end();
          router.push("/platform/support");
        }}
      >
        End session
      </Button>
    </div>
  );
}
