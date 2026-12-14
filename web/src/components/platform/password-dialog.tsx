"use client";

import * as React from "react";
import { Copy, Eye, EyeOff, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { generatePassword, passwordProblem } from "@/lib/store/platform";

/** Password input with show/hide, generate and copy. Shared by the user-management and staff screens. */
export function PasswordInput({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  const [show, setShow] = React.useState(false);
  return (
    <div className="flex gap-1.5">
      <div className="relative flex-1">
        <Input
          id={id}
          type={show ? "text" : "password"}
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          className="pr-9 font-mono"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute top-1/2 right-2 -translate-y-1/2 text-ink-3 hover:text-ink"
          aria-label={show ? "Hide password" : "Show password"}
        >
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <Button onClick={() => { onChange(generatePassword()); setShow(true); }} aria-label="Generate a strong password"><Wand2 /> Generate</Button>
      <Button
        size="icon"
        disabled={!value}
        aria-label="Copy password"
        onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Password copied"), () => toast.error("Could not copy"))}
      >
        <Copy />
      </Button>
    </div>
  );
}

/** Dialog to set (or reset) someone's password. */
export function SetPasswordDialog({
  open,
  onOpenChange,
  name,
  context,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  name: string;
  context?: string;
  onSave: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [errors, setErrors] = React.useState<{ password?: string; confirm?: string }>({});
  const [busy, setBusy] = React.useState(false);
  const reset = () => { setPassword(""); setConfirm(""); setErrors({}); };

  const save = async () => {
    const e: typeof errors = {};
    const problem = passwordProblem(password);
    if (problem) e.password = problem;
    else if (confirm !== password) e.confirm = "Passwords do not match";
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await onSave(password);
      toast.success(`Password set for ${name}`, { description: "Share it over a secure channel. Their existing sessions were signed out." });
      onOpenChange(false);
      reset();
    } catch {
      // The store already showed the API error.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}
      title={`Set password · ${name}`}
      description={context ?? "Replaces the current password and signs them out everywhere"}
      size="sm"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Set password"}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="New password" required layout="vertical" htmlFor="pw-new" error={errors.password} hint="At least 10 characters with letters and numbers">
          <PasswordInput id="pw-new" value={password} onChange={(v) => { setPassword(v); setConfirm(""); }} invalid={!!errors.password} />
        </Field>
        <Field label="Confirm password" required layout="vertical" htmlFor="pw-confirm" error={errors.confirm}>
          <Input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={!!errors.confirm} className="font-mono" />
        </Field>
        <p className="text-xs text-ink-3">Tip: after generating, use “Copy” and paste it into the confirm box.</p>
      </div>
    </Dialog>
  );
}
