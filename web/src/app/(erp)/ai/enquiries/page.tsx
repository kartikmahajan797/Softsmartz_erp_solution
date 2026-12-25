"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Globe, Mail, MessageCircle, Phone, PhoneCall, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { ListPage } from "@/components/erp/list-page";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog, Sheet } from "@/components/ui/overlay";
import { type AiEnquiry, aiNow, ENQUIRY_STAGES, type EnquiryStatus, useAi } from "@/lib/store/ai";
import { formatDate, formatDateTime, formatINR0, formatLakh } from "@/lib/utils";

const SOURCE: Record<AiEnquiry["source"], { label: string; icon: React.ReactNode }> = {
  call: { label: "AI call", icon: <PhoneCall className="size-3.5" /> },
  whatsapp: { label: "WhatsApp", icon: <MessageCircle className="size-3.5" /> },
  email: { label: "Email", icon: <Mail className="size-3.5" /> },
  web: { label: "Website", icon: <Globe className="size-3.5" /> },
};

const STAGE_TONE: Record<EnquiryStatus, Tone> = { new: "info", qualified: "brand", quoted: "progress", won: "success", lost: "neutral" };
const STAGE_DOT: Record<EnquiryStatus, string> = { new: "bg-info", qualified: "bg-primary-600", quoted: "bg-progress", won: "bg-success", lost: "bg-ink-3" };

const scoreTone = (s: number): Tone => (s >= 75 ? "success" : s >= 50 ? "warning" : "danger");

function ScoreChip({ score }: { score: number }) {
  return (
    <Badge tone={scoreTone(score)} dot={false} className="gap-1">
      <Sparkles className="size-3" /> {score}
    </Badge>
  );
}

export default function EnquiryInboxPage() {
  const enquiries = useAi((s) => s.enquiries);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const open = enquiries.find((e) => e.id === openId) ?? null;

  const today = aiNow().slice(0, 10);
  const openPipeline = enquiries.filter((e) => e.status !== "won" && e.status !== "lost");
  const closed = enquiries.filter((e) => e.status === "won" || e.status === "lost");
  const winRate = closed.length ? Math.round((enquiries.filter((e) => e.status === "won").length / closed.length) * 100) : 0;

  return (
    <>
      <ListPage<AiEnquiry>
        title="Enquiry inbox"
        subtitle="Enquiries captured by the AI calling agents, WhatsApp, email and the website"
        crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Enquiry inbox" }]}
        rows={enquiries}
        defaultView="kanban"
        onRowClick={(e) => setOpenId(e.id)}
        onNew={() => setAdding(true)}
        newLabel="Add enquiry"
        placeholder="Search company, product, contact…"
        search={(e) => `${e.number} ${e.company} ${e.contact} ${e.product} ${e.city} ${e.phone}`}
        stats={[
          { label: "New today", value: enquiries.filter((e) => e.createdAt.slice(0, 10) === today).length, hint: `${enquiries.filter((e) => e.status === "new").length} waiting to qualify`, tone: "info", filter: "st_new" },
          { label: "Qualified", value: enquiries.filter((e) => e.status === "qualified").length, hint: "Ready for quotation", filter: "st_qualified" },
          { label: "Open pipeline", value: formatLakh(openPipeline.reduce((a, e) => a + e.estValue, 0)), hint: `${openPipeline.length} enquiries`, tone: "success" },
          { label: "Win rate", value: `${winRate}%`, hint: `${closed.length} closed`, tone: winRate >= 50 ? "success" : "warning" },
        ]}
        filters={[
          ...(Object.keys(SOURCE) as AiEnquiry["source"][]).map((k) => ({ key: `src_${k}`, label: SOURCE[k].label, group: "Source", test: (e: AiEnquiry) => e.source === k })),
          ...ENQUIRY_STAGES.map((s) => ({ key: `st_${s.key}`, label: s.label, group: "Stage", test: (e: AiEnquiry) => e.status === s.key })),
          { key: "sc_hot", label: "Hot (score ≥ 75)", group: "AI score", test: (e) => e.score >= 75 },
          { key: "sc_warm", label: "Warm (50–74)", group: "AI score", test: (e) => e.score >= 50 && e.score < 75 },
          { key: "sc_cold", label: "Cold (< 50)", group: "AI score", test: (e) => e.score < 50 },
        ]}
        groups={[
          { key: "source", label: "Source", by: (e) => SOURCE[e.source].label },
          { key: "stage", label: "Stage", by: (e) => ENQUIRY_STAGES.find((s) => s.key === e.status)?.label ?? e.status },
        ]}
        kanban={{
          columns: ENQUIRY_STAGES.map((s) => ({ key: s.key, label: s.label, tone: STAGE_DOT[s.key] })),
          columnOf: (e) => e.status,
          card: (e) => (
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold leading-tight">{e.company}</span>
                <ScoreChip score={e.score} />
              </div>
              <div className="text-xs text-ink-2">{e.product} × {e.qty.toLocaleString("en-IN")} {e.uom}</div>
              <div className="flex items-center justify-between text-xs text-ink-3">
                <span className="flex items-center gap-1">{SOURCE[e.source].icon} {SOURCE[e.source].label}</span>
                <span className="tabular font-medium text-ink">{formatLakh(e.estValue)}</span>
              </div>
              <div className="text-2xs text-ink-3">Needed by {e.requiredBy ? formatDate(e.requiredBy) : "—"} · {e.number}</div>
            </div>
          ),
        }}
        columns={[
          { key: "number", header: "Enquiry", value: (e) => e.number, cell: (e) => <span className="font-mono text-[12.5px] font-medium">{e.number}</span> },
          { key: "company", header: "Company", value: (e) => e.company, cell: (e) => <div className="leading-tight"><div className="font-medium">{e.company}</div><div className="text-xs text-ink-3">{e.contact} · {e.city}</div></div> },
          { key: "product", header: "Requirement", value: (e) => e.product, cell: (e) => <span>{e.product} × {e.qty.toLocaleString("en-IN")} {e.uom}</span> },
          { key: "source", header: "Source", value: (e) => e.source, cell: (e) => <span className="flex items-center gap-1.5 text-ink-2">{SOURCE[e.source].icon} {SOURCE[e.source].label}</span> },
          { key: "score", header: "AI score", align: "center", value: (e) => e.score, cell: (e) => <ScoreChip score={e.score} /> },
          { key: "value", header: "Est. value", align: "right", value: (e) => e.estValue, cell: (e) => <span className="tabular">{formatINR0(e.estValue)}</span>, total: (rows) => <span className="tabular">{formatINR0(rows.reduce((a, e) => a + e.estValue, 0))}</span> },
          { key: "required", header: "Needed by", value: (e) => e.requiredBy, cell: (e) => formatDate(e.requiredBy) },
          { key: "status", header: "Stage", value: (e) => e.status, cell: (e) => <Badge tone={STAGE_TONE[e.status]}>{ENQUIRY_STAGES.find((s) => s.key === e.status)?.label}</Badge> },
        ]}
      />
      {open && <EnquiryPanel key={open.id} e={open} onClose={() => setOpenId(null)} />}
      {adding && <AddEnquiryDialog onClose={() => setAdding(false)} onCreated={(id) => setOpenId(id)} />}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-2 py-1.5 text-sm">
      <span className="text-ink-3">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

function EnquiryPanel({ e, onClose }: { e: AiEnquiry; onClose: () => void }) {
  const update = useAi((s) => s.updateEnquiry);
  const isLive = useAi((s) => s.mode === "api");
  const router = useRouter();
  const [losing, setLosing] = React.useState(false);
  const [reason, setReason] = React.useState("Price");
  const [note, setNote] = React.useState("");

  const move = (status: EnquiryStatus, msg: string) => {
    update(e.id, { status });
    toast.success(msg);
  };

  const draftQuote = () => {
    update(e.id, { status: "quoted", quotationNumber: "QT-2026-00116 (draft)" });
    toast.success("AI drafted quotation QT-2026-00116", {
      description: "Waiting for your approval in Task approvals",
      action: { label: "Open", onClick: () => router.push("/ai/tasks") },
    });
  };

  const closed = e.status === "won" || e.status === "lost";

  return (
    <Sheet
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={<span className="flex items-center gap-2">{e.number} <Badge tone={STAGE_TONE[e.status]}>{ENQUIRY_STAGES.find((s) => s.key === e.status)?.label}</Badge></span>}
      width={520}
      footer={
        closed ? (
          <Button onClick={() => move("qualified", "Enquiry reopened")}>Reopen</Button>
        ) : (
          <>
            <Button variant="danger" onClick={() => setLosing(true)}>Mark lost</Button>
            {e.status === "new" && <Button onClick={() => move("qualified", `${e.company} qualified`)}>Qualify</Button>}
            {e.status !== "quoted" && <Button onClick={() => move("quoted", "Marked as quoted")}>Mark quoted</Button>}
            {e.status === "quoted" && <Button onClick={() => move("won", `${e.company} won`)}>Mark won</Button>}
            {isLive && !e.quotationNumber && <Button variant="primary" onClick={() => router.push("/sales/quotations/new")}>Make a quotation</Button>}
            {!isLive && !e.quotationNumber && <Button variant="primary" onClick={draftQuote}><Sparkles /> Draft quotation with AI</Button>}
          </>
        )
      }
    >
      <div className="space-y-4">
        <div>
          <div className="text-lg font-semibold">{e.company}</div>
          <div className="text-sm text-ink-2">{e.product} × {e.qty.toLocaleString("en-IN")} {e.uom}</div>
        </div>

        <div className="rounded-lg border border-primary-100 bg-primary-50/60 p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-primary-700"><Sparkles className="size-3.5" /> AI assessment</span>
            <ScoreChip score={e.score} />
          </div>
          <p className="text-sm text-ink-2">{e.aiNote}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className={e.score >= 75 ? "h-full bg-success" : e.score >= 50 ? "h-full bg-warning" : "h-full bg-danger"} style={{ width: `${e.score}%` }} />
          </div>
        </div>

        <div className="divide-y divide-line">
          <Row label="Contact">{e.contact}</Row>
          <Row label="Phone"><a href={`tel:${e.phone}`} className="flex items-center gap-1.5 text-primary-700 hover:underline"><Phone className="size-3.5" /> {e.phone}</a></Row>
          {e.email && <Row label="Email">{e.email}</Row>}
          <Row label="City">{e.city}</Row>
          <Row label="Specification">{e.spec}</Row>
          <Row label="Quantity">{e.qty.toLocaleString("en-IN")} {e.uom}</Row>
          {e.targetPrice !== undefined && <Row label="Target price">{formatINR0(e.targetPrice)} / unit</Row>}
          <Row label="Needed by">{e.requiredBy ? formatDate(e.requiredBy) : "—"}</Row>
          <Row label="Est. value"><span className="tabular font-medium">{formatINR0(e.estValue)}</span></Row>
          <Row label="Source">
            <span className="flex items-center gap-1.5">
              {SOURCE[e.source].icon} {SOURCE[e.source].label}
              {e.callId && <Link href={`/ai/calls/${e.callId}`} className="ml-1 text-primary-700 hover:underline">Open call →</Link>}
            </span>
          </Row>
          {e.quotationNumber && <Row label="Quotation"><Link href="/sales/quotations" className="font-mono text-primary-700 hover:underline">{e.quotationNumber}</Link></Row>}
          {e.lostReason && <Row label="Lost reason">{e.lostReason}</Row>}
          <Row label="Assigned to">{e.assignedTo}</Row>
          <Row label="Received">{formatDateTime(e.createdAt)}</Row>
        </div>
      </div>

      <Dialog
        open={losing}
        onOpenChange={setLosing}
        title="Mark enquiry as lost"
        size="sm"
        footer={
          <>
            <Button onClick={() => setLosing(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                update(e.id, { status: "lost", lostReason: note.trim() ? `${reason} — ${note.trim()}` : reason });
                setLosing(false);
                toast(`${e.number} marked lost`);
              }}
            >
              Mark lost
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Reason" layout="vertical" htmlFor="lr">
            <Select id="lr" value={reason} onChange={(x) => setReason(x.target.value)}>
              {["Price", "Lead time", "Spec not feasible", "No response", "Went to competitor", "Other"].map((r) => <option key={r}>{r}</option>)}
            </Select>
          </Field>
          <Field label="Note" layout="vertical" htmlFor="ln">
            <Textarea id="ln" rows={3} value={note} onChange={(x) => setNote(x.target.value)} />
          </Field>
        </div>
      </Dialog>
    </Sheet>
  );
}

function AddEnquiryDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const add = useAi((s) => s.addEnquiry);
  const [f, setF] = React.useState({
    source: "email" as AiEnquiry["source"], company: "", contact: "", phone: "", email: "", city: "",
    product: "", spec: "", qty: "", uom: "nos", requiredBy: "", estValue: "",
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  const save = () => {
    const e: Record<string, string> = {};
    if (!f.company.trim()) e.company = "Required";
    if (!f.contact.trim()) e.contact = "Required";
    if (!/^\+?[\d\s-]{10,15}$/.test(f.phone)) e.phone = "Enter a valid phone";
    if (!f.product.trim()) e.product = "Required";
    if (!(Number(f.qty) > 0)) e.qty = "Enter a quantity";
    if (!f.requiredBy) e.requiredBy = "Required";
    setErrors(e);
    if (Object.keys(e).length) return;
    const id = add({
      source: f.source, company: f.company.trim(), contact: f.contact.trim(), phone: f.phone.trim(), email: f.email.trim() || undefined,
      city: f.city.trim(), product: f.product.trim(), spec: f.spec.trim() || "—", qty: Number(f.qty), uom: f.uom, requiredBy: f.requiredBy,
      status: "new", score: 50, aiNote: "Added manually — the AI will score it once the requirement is reviewed.",
      estValue: Number(f.estValue) || 0, assignedTo: useAi.getState().mode === "api" ? "" : "Neha Kulkarni",
    });
    toast.success("Enquiry added");
    onClose();
    onCreated(id);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="Add enquiry"
      description="For enquiries that came in outside the AI agents"
      size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Add enquiry</Button></>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company" required layout="vertical" htmlFor="ae-c" error={errors.company}><Input id="ae-c" value={f.company} onChange={(x) => set("company", x.target.value)} /></Field>
        <Field label="Source" layout="vertical" htmlFor="ae-s">
          <Select id="ae-s" value={f.source} onChange={(x) => set("source", x.target.value)}>
            {(Object.keys(SOURCE) as AiEnquiry["source"][]).map((k) => <option key={k} value={k}>{SOURCE[k].label}</option>)}
          </Select>
        </Field>
        <Field label="Contact person" required layout="vertical" htmlFor="ae-p" error={errors.contact}><Input id="ae-p" value={f.contact} onChange={(x) => set("contact", x.target.value)} /></Field>
        <Field label="Phone" required layout="vertical" htmlFor="ae-ph" error={errors.phone}><Input id="ae-ph" value={f.phone} placeholder="+91 98xxx xxxxx" onChange={(x) => set("phone", x.target.value)} /></Field>
        <Field label="Email" layout="vertical" htmlFor="ae-e"><Input id="ae-e" type="email" value={f.email} onChange={(x) => set("email", x.target.value)} /></Field>
        <Field label="City" layout="vertical" htmlFor="ae-ci"><Input id="ae-ci" value={f.city} onChange={(x) => set("city", x.target.value)} /></Field>
        <Field label="Product / part" required layout="vertical" htmlFor="ae-pr" error={errors.product}><Input id="ae-pr" value={f.product} onChange={(x) => set("product", x.target.value)} /></Field>
        <Field label="Specification" layout="vertical" htmlFor="ae-sp"><Input id="ae-sp" value={f.spec} placeholder="Material, drawing, tolerance" onChange={(x) => set("spec", x.target.value)} /></Field>
        <div className="grid grid-cols-[1fr_100px] gap-2">
          <Field label="Quantity" required layout="vertical" htmlFor="ae-q" error={errors.qty}><Input id="ae-q" type="number" min={0} value={f.qty} onChange={(x) => set("qty", x.target.value)} /></Field>
          <Field label="Unit" layout="vertical" htmlFor="ae-u">
            <Select id="ae-u" value={f.uom} onChange={(x) => set("uom", x.target.value)}>{["nos", "kg", "sets", "nos / month"].map((u) => <option key={u}>{u}</option>)}</Select>
          </Field>
        </div>
        <Field label="Needed by" required layout="vertical" htmlFor="ae-r" error={errors.requiredBy}><Input id="ae-r" type="date" value={f.requiredBy} onChange={(x) => set("requiredBy", x.target.value)} /></Field>
        <Field label="Estimated value (₹)" layout="vertical" htmlFor="ae-v"><Input id="ae-v" type="number" min={0} value={f.estValue} onChange={(x) => set("estValue", x.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
