"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, Tablet } from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/shell/sidebar";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form";
import { findAccount, ROLES, type TenantSession, useApp } from "@/lib/store/app";
import { cn } from "@/lib/utils";

const T = {
  en: {
    welcome: "Welcome back",
    sub: "Sign in to Shakti Precision's workspace",
    email: "Work email",
    password: "Password",
    forgot: "Forgot password?",
    remember: "Keep me signed in on this device",
    signIn: "Sign in",
    operator: "Operator on a shop-floor terminal?",
    operatorCta: "Sign in with PIN",
  },
  hi: {
    welcome: "फिर से स्वागत है",
    sub: "शक्ति प्रिसिज़न के वर्कस्पेस में साइन इन करें",
    email: "ईमेल",
    password: "पासवर्ड",
    forgot: "पासवर्ड भूल गए?",
    remember: "इस डिवाइस पर साइन इन रखें",
    signIn: "साइन इन",
    operator: "शॉप-फ्लोर टर्मिनल पर ऑपरेटर?",
    operatorCta: "PIN से साइन इन",
  },
};

const BULLETS = [
  "Order-to-dispatch in one place — sales, purchase, production, job-work",
  "GST invoices with e-invoice IRN and e-way bill, Tally export",
  "Offline operator app: 3-tap entries in Hindi or English",
];

export default function LoginPage() {
  const router = useRouter();
  const lang = useApp((s) => s.lang);
  const setLang = useApp((s) => s.setLang);
  const signIn = useApp((s) => s.signIn);
  const signedIn = useApp((s) => s.signedIn);
  const t = T[lang];
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [errors, setErrors] = React.useState<{ email?: string; password?: string }>({});
  const [loading, setLoading] = React.useState(false);

  // Already signed in on this device: go straight to the workspace.
  React.useEffect(() => {
    if (signedIn) router.replace("/dashboard");
  }, [signedIn, router]);

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    const err: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email)) err.email = "Enter a valid email address";
    if (!password) err.password = "Enter your password";
    setErrors(err);
    if (Object.keys(err).length) return;
    setLoading(true);
    void (async () => {
      try {
        // Tenant users whose passwords are set from the super-admin console (User management).
        const response = await fetch("/api/v1/tenant-auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        if (response.ok) {
          const result = (await response.json()) as TenantSession;
          const role = result.user.role in ROLES ? result.user.role : "owner";
          // The session carries the modules super admin enabled for this tenant.
          signIn(role, { user: result.user, tenant: result.tenant, features: Array.isArray(result.features) ? result.features : [] });
          toast.success(`Welcome, ${result.user.name.split(" ")[0]}`, { description: `${result.tenant.shortName} · ${ROLES[role].label}` });
          router.push("/dashboard");
          return;
        }
        if (response.status !== 401) throw new Error("Sign-in service is unavailable");
      } catch {
        // API not reachable: fall through to the demo accounts below.
      } finally {
        setLoading(false);
      }
      const acc = findAccount(email);
      if (!acc || acc.password !== password) {
        setErrors({ password: "Incorrect email or password" });
        return;
      }
      signIn(acc.role);
      toast.success(`Welcome, ${ROLES[acc.role].user.split(" ")[0]}`, { description: `Signed in as ${ROLES[acc.role].label}` });
      router.push("/dashboard");
    })();
  };

  return (
    <div className="flex min-h-screen bg-surface">
      {/* Brand panel */}
      <aside className="relative hidden w-[46%] max-w-[640px] flex-col justify-between overflow-hidden bg-brand-900 p-10 text-white lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: "radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)", backgroundSize: "22px 22px" }}
        />
        <div className="relative">
          <Logo />
        </div>
        <div className="relative">
          <h1 className="max-w-md text-[32px] leading-tight font-semibold tracking-tight">
            Run your factory floor and your books from one place.
          </h1>
          <ul className="mt-6 space-y-3">
            {BULLETS.map((b) => (
              <li key={b} className="flex gap-3 text-[15px] text-white/75">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-500/30 text-[#7fe0d8]">
                  <Check className="size-3" />
                </span>
                {b}
              </li>
            ))}
          </ul>
          <FactoryArt />
        </div>
        <div className="relative flex items-center justify-between text-xs text-white/45">
          <span>Data hosted in India · AWS Mumbai</span>
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" /> Encrypted · audit-logged
          </span>
        </div>
      </aside>

      {/* Form */}
      <main className="flex flex-1 flex-col">
        <div className="flex items-center justify-between px-6 py-5 sm:px-10">
          <div className="lg:hidden">
            <div className="flex items-center gap-2.5">
              <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
                <rect width="32" height="32" rx="8" fill="#0d7377" />
                <path d="M8 23V12l5 3.2V12l5 3.2V9h6v14z" fill="#fff" />
                <rect x="19.5" y="11" width="3" height="3" rx=".6" fill="#e8891c" />
              </svg>
              <span className="text-[15px] font-semibold">Factory ERP</span>
            </div>
          </div>
          <div className="ml-auto flex rounded-md border border-line-strong p-0.5 text-xs" role="group" aria-label="Language">
            {(["en", "hi"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                aria-pressed={lang === l}
                className={cn("h-6 rounded px-2.5 font-medium", lang === l ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}
              >
                {l === "en" ? "EN" : "हिंदी"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center px-6 pb-10 sm:px-10">
          <div className="w-full max-w-[380px]">
              <form onSubmit={submitPassword} noValidate className="anim-fade">
                <h2 className="text-2xl font-semibold tracking-tight">{t.welcome}</h2>
                <p className="mt-1 text-sm text-ink-3">{t.sub}</p>

                <div className="mt-8 space-y-4">
                  <div>
                    <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-ink-2">{t.email}</label>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      className="h-10"
                      value={email}
                      placeholder="name@company.com"
                      aria-invalid={!!errors.email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                    {errors.email && <p className="mt-1 text-xs text-danger">{errors.email}</p>}
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label htmlFor="password" className="text-sm font-medium text-ink-2">{t.password}</label>
                      <button
                        type="button"
                        className="text-xs font-medium text-primary-700 hover:underline"
                        onClick={() => toast("Reset link sent", { description: `Check ${email || "your inbox"}` })}
                      >
                        {t.forgot}
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="password"
                        type={show ? "text" : "password"}
                        autoComplete="current-password"
                        className="h-10 pr-10"
                        value={password}
                        aria-invalid={!!errors.password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setShow((s) => !s)}
                        className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-ink-3 hover:text-ink"
                        aria-label={show ? "Hide password" : "Show password"}
                      >
                        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    {errors.password && <p className="mt-1 text-xs text-danger">{errors.password}</p>}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-ink-2">
                    <Checkbox defaultChecked /> {t.remember}
                  </label>
                </div>

                <Button type="submit" variant="primary" size="lg" className="mt-6 w-full justify-center" disabled={loading}>
                  {loading && <Loader2 className="animate-spin" />}
                  {t.signIn}
                </Button>

                <div className="my-6 flex items-center gap-3 text-xs text-ink-3">
                  <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
                </div>

                <Link
                  href="/shopfloor"
                  className="flex items-center gap-3 rounded-lg border border-line-strong px-4 py-3 shadow-xs transition-colors hover:bg-surface-2"
                >
                  <span className="flex size-9 items-center justify-center rounded-md bg-accent-100 text-accent-500">
                    <Tablet className="size-4" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-xs text-ink-3">{t.operator}</span>
                    <span className="block text-sm font-medium">{t.operatorCta}</span>
                  </span>
                  <KeyRound className="size-4 text-ink-3" />
                </Link>
              </form>
          </div>
        </div>

        <footer className="flex flex-wrap justify-center gap-x-5 gap-y-1 px-6 py-5 text-xs text-ink-3">
          <span>© 2026 Factory ERP</span>
          <a href="#" className="hover:text-ink">Privacy</a>
          <a href="#" className="hover:text-ink">Terms</a>
          <a href="#" className="hover:text-ink">Status</a>
        </footer>
      </main>
    </div>
  );
}

/** Subtle line illustration: a factory shed with a CNC machine and conveyor. */
function FactoryArt() {
  return (
    <svg viewBox="0 0 420 150" className="mt-10 w-full max-w-md text-white" fill="none" aria-hidden>
      <g stroke="currentColor" strokeOpacity=".22" strokeWidth="1.5">
        <path d="M10 140h400" />
        <path d="M30 140V70l50 30V70l50 30V70l50 30v40" />
        <path d="M170 140V40h18v60" />
        <rect x="58" y="112" width="18" height="28" />
        <rect x="100" y="112" width="40" height="14" />
        <rect x="230" y="88" width="76" height="52" rx="4" />
        <rect x="242" y="98" width="34" height="26" rx="2" />
        <circle cx="292" cy="104" r="4" />
        <path d="M286 118h12M286 126h12" />
        <path d="M320 128h80M320 140h80" />
        <circle cx="330" cy="134" r="5" />
        <circle cx="360" cy="134" r="5" />
        <circle cx="390" cy="134" r="5" />
      </g>
      <rect x="338" y="112" width="16" height="14" rx="2" fill="#e8891c" fillOpacity=".75" />
      <rect x="368" y="114" width="14" height="12" rx="2" fill="#5fd0c9" fillOpacity=".5" />
      <path d="M179 34c6-8 16-8 20-16" stroke="#fff" strokeOpacity=".18" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
