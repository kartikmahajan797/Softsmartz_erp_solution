"use client";

import * as React from "react";
import { Mail, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { company, type Party } from "@/lib/data/masters";
import { balanceDue, useFinance } from "@/lib/store/finance";
import { tenantApi } from "@/lib/tenant-sync";
import { formatDate, formatINR, TODAY } from "@/lib/utils";

type Channel = "whatsapp" | "email" | "sms";
const mobile = (p: string) => { const d = p.replace(/\D/g, "").replace(/^0+/, ""); const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d; return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : ""; };

/** Payment reminders: sent by the server when a channel is set up, or opened in the user's own WhatsApp. */
export function ReminderDialog({ parties, onClose }: { parties: Party[]; onClose: () => void }) {
  const invoices = useFinance((s) => s.invoices);
  const [on, setOn] = React.useState<Record<Channel, boolean> | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    tenantApi<{ channels: Record<Channel, boolean> }>("messages", "").then((r) => live && setOn(r.channels), () => live && setOn({ whatsapp: false, email: false, sms: false }));
    return () => { live = false; };
  }, []);

  const text = (p: Party) => {
    const open = invoices.filter((i) => i.customerId === p.id && i.status === "posted" && balanceDue(i) > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const late = open.filter((i) => i.dueDate < TODAY).reduce((a, i) => a + balanceDue(i), 0);
    return `Dear ${p.name}, this is a payment reminder from ${company.name}. ${formatINR(open.reduce((a, i) => a + balanceDue(i), 0))} is outstanding${late ? `, of which ${formatINR(late)} is past due` : ""}: ${open.slice(0, 5).map((i) => `${i.number} (${formatINR(balanceDue(i))}, due ${formatDate(i.dueDate)})`).join("; ")}. Please ignore this if you have already paid.`;
  };
  const send = async (channel: Channel) => {
    setBusy(true);
    try {
      const r = await tenantApi<{ queued: number; skipped: { name: string; reason: string }[] }>("messages", "/reminders", "POST", { channel, customerIds: parties.map((p) => p.id) });
      const note = r.skipped.map((s) => `${s.name}: ${s.reason}`).join(" · ");
      if (r.queued) toast.success(`${r.queued} reminder${r.queued > 1 ? "s" : ""} queued`, { description: note || undefined });
      else toast.warning("No reminder was sent", { description: note });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send the reminders");
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Payment reminders" size="lg"
      description={on && !on.whatsapp && !on.email ? "Automatic sending is not set up on the server yet. You can still send each one from your own WhatsApp." : "One message per customer, at most once a day."}
      footer={<><Button onClick={onClose}>Close</Button>
        {on?.email && <Button disabled={busy} onClick={() => void send("email")}><Mail /> Send {parties.length} by email</Button>}
        {on?.whatsapp && <Button variant="primary" disabled={busy} onClick={() => void send("whatsapp")}><MessageCircle /> Send {parties.length} on WhatsApp</Button>}</>}>
      <ul className="space-y-3">{parties.map((p) => (
        <li key={p.id} className="rounded-lg border border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-sm">
            <span className="font-medium">{p.name} <span className="font-normal text-ink-3">{p.phone || "no phone number"}</span></span>
            {mobile(p.phone) ? <a className="text-sm font-medium text-primary-700 hover:underline" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${mobile(p.phone)}?text=${encodeURIComponent(text(p))}`}>Open in WhatsApp</a> : <span className="text-xs text-danger">Add a valid mobile number</span>}
          </div>
          <p className="px-3 py-2 text-sm text-ink-2">{text(p)}</p>
        </li>
      ))}</ul>
    </Dialog>
  );
}
