"use client";

import * as React from "react";
import { AlertTriangle, Check, CheckCircle2, Download, FileSpreadsheet, FileUp, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SettingsShell } from "@/components/settings/settings-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { type Checked, checkRows, type Entity, FIELDS, findHeader, readTallyXml, suggestMapping } from "@/lib/import";
import { existingRecords, runImport } from "@/lib/run-import";
import { useRole } from "@/lib/store/app";
import { downloadXlsx, readCsv, readXlsx } from "@/lib/xlsx";

type Source = "excel" | "tally";

const ENTITIES: { k: Entity; l: string; d: string }[] = [
  { k: "items", l: "Items", d: "Codes, names, UoM, HSN, GST rate, reorder levels" },
  { k: "customers", l: "Customers", d: "GSTIN, state, credit limits, terms" },
  { k: "vendors", l: "Vendors", d: "GSTIN, MSME status, terms" },
  { k: "opening", l: "Opening stock", d: "Quantity and value by warehouse and batch" },
];
const SAMPLE: Record<Entity, string[]> = {
  items: ["RM-BAR-EN8-32", "MS Round Bar EN8 32 mm", "", "kg", "721420", "18", "Raw material", "1500", "68"],
  customers: ["Example Motors Ltd", "", "Maharashtra", "Pune", "A Joshi", "9800000000", "500000", "45"],
  vendors: ["Example Steel Traders", "", "Maharashtra", "Pune", "B Patil", "9800000000", "", "30"],
  opening: ["RM-BAR-EN8-32", "Main Store", "B-01", "1180", "69.4"],
};
const MAX_ROWS = 5000;

const STEPS = ["Source", "Upload", "Map columns", "Validate", "Import"];

export default function ImportPage() {
  const role = useRole();
  const input = React.useRef<HTMLInputElement>(null);
  const [step, setStep] = React.useState(0);
  const [source, setSource] = React.useState<Source>("excel");
  const [entity, setEntity] = React.useState<Entity>("items");
  const [file, setFile] = React.useState("");
  const [uploading, setUploading] = React.useState(false);
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [rows, setRows] = React.useState<{ row: number; cells: string[] }[]>([]);
  const [suggested, setSuggested] = React.useState<{ field: string; confidence: number }[]>([]);
  const [mapping, setMapping] = React.useState<string[]>([]);
  const [checked, setChecked] = React.useState<Checked | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [result, setResult] = React.useState<Awaited<ReturnType<typeof runImport>> | null>(null);
  const ent = ENTITIES.find((e) => e.k === entity)!;
  const fields = FIELDS[entity];
  const errs = checked?.issues ?? [];
  const done = !!result;

  const reset = () => { setStep(0); setFile(""); setHeaders([]); setRows([]); setMapping([]); setChecked(null); setResult(null); setProgress(null); };

  const read = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return toast.error("The file is larger than 10 MB");
    setUploading(true);
    try {
      let table: string[][];
      if (source === "tally") {
        const buf = new Uint8Array(await f.arrayBuffer());
        // Tally usually exports UTF-16.
        const enc = buf[0] === 0xff && buf[1] === 0xfe ? "utf-16le" : buf[0] === 0xfe && buf[1] === 0xff ? "utf-16be" : buf[1] === 0 ? "utf-16le" : "utf-8";
        table = readTallyXml(entity, new TextDecoder(enc).decode(buf));
      } else if (/\.xlsx$/i.test(f.name)) table = await readXlsx(await f.arrayBuffer());
      else if (/\.(csv|txt)$/i.test(f.name)) table = readCsv(await f.text());
      else throw new Error("Choose an .xlsx or .csv file. Save an old .xls file as .xlsx first.");
      const head = findHeader(entity, table);
      const data = table.map((cells, i) => ({ row: i + 1, cells })).slice(head + 1).filter((r) => r.cells.some((c) => c?.trim()));
      if (!data.length) throw new Error(source === "tally" ? `No ${ent.l.toLowerCase()} found in this Tally file` : "No rows found in this file");
      if (data.length > MAX_ROWS) throw new Error(`This file has ${data.length} rows. Import up to ${MAX_ROWS} at a time.`);
      const cols = table[head].map((h, i) => h?.trim() || `Column ${i + 1}`);
      const guess = suggestMapping(entity, cols, data.map((r) => r.cells));
      setFile(f.name); setHeaders(cols); setRows(data); setSuggested(guess); setMapping(guess.map((g) => g.field)); setStep(2);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not read this file");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  const table = () => rows.map((r) => ({ row: r.row, data: Object.fromEntries(mapping.map((f, i) => [f, r.cells[i] ?? ""] as const).filter(([f]) => f)) }));

  const validate = () => {
    const missing = fields.filter((f) => f.required && !mapping.includes(f.key));
    if (missing.length) return toast.error(`Map required field${missing.length > 1 ? "s" : ""}: ${missing.map((f) => f.label).join(", ")}`);
    const twice = mapping.find((m, i) => m && mapping.indexOf(m) !== i);
    if (twice) return toast.error(`'${fields.find((f) => f.key === twice)?.label}' is mapped twice`);
    setChecked(checkRows(entity, table(), existingRecords()));
    setStep(3);
  };

  const commit = async () => {
    if (!checked) return;
    setProgress(0);
    const r = await runImport(entity, checked, new Map(table().map((t) => [t.row, t.data])), role.user, setProgress);
    setProgress(null);
    setResult(r);
    setStep(4);
  };

  const downloadErrors = () => downloadXlsx(`import-errors-${entity}.xlsx`, [
    ["Row", "Field", "Value", "Problem", "Result"],
    ...errs.map((e) => [e.row, e.field, e.value, e.error, e.kind === "error" ? "Skipped" : "Imported with warning"]),
    ...(result?.failed ?? []).map((f) => [f.row, "", "", f.error, "Not saved"]),
  ], "Errors");
  const template = () => downloadXlsx(`${entity}-template.xlsx`, [fields.map((f) => f.label), SAMPLE[entity]], ent.l);

  return (
    <SettingsShell title="Data import" actions={step > 0 && <Button onClick={reset}><RotateCcw /> Start over</Button>}>
      <div className="mx-auto max-w-5xl">
        {/* Stepper */}
        <ol className="mb-5 flex flex-wrap items-center gap-2" aria-label="Import steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2">
              <span className={cn("flex size-6 items-center justify-center rounded-full text-xs font-semibold", i < step || done ? "bg-primary-600 text-white" : i === step ? "bg-primary-50 text-primary-700 ring-2 ring-primary-500" : "bg-surface-3 text-ink-3")}>
                {i < step || done ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("text-sm", i === step ? "font-semibold" : "text-ink-3")}>{s}</span>
              {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line-strong sm:w-10" />}
            </li>
          ))}
        </ol>

        <div className="rounded-xl border border-line bg-surface shadow-xs">
          {step === 0 && (
            <div className="space-y-6 p-5">
              <div>
                <h2 className="mb-2 text-sm font-semibold">1. Where is the data coming from?</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {([["excel", "Excel or CSV", "Use our template or your own sheet", FileSpreadsheet], ["tally", "Tally XML", "Export from Tally: Display, List of Accounts or Stock Summary, then Export as XML", FileUp]] as const).map(([k, l, d, Icon]) => (
                    <label key={k} className={cn("flex cursor-pointer gap-3 rounded-lg border p-4", source === k ? "border-primary-500 bg-primary-50/60 ring-3 ring-primary-500/10" : "border-line hover:border-line-strong")}>
                      <input type="radio" name="src" className="sr-only" checked={source === k} onChange={() => setSource(k)} />
                      <Icon className="size-6 text-primary-600" />
                      <span><span className="block text-sm font-medium">{l}</span><span className="block text-xs text-ink-3">{d}</span></span>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <h2 className="mb-2 text-sm font-semibold">2. What are you importing?</h2>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {ENTITIES.map((e) => (
                    <label key={e.k} className={cn("cursor-pointer rounded-lg border p-3", entity === e.k ? "border-primary-500 bg-primary-50/60" : "border-line hover:border-line-strong")}>
                      <input type="radio" name="ent" className="sr-only" checked={entity === e.k} onChange={() => setEntity(e.k)} />
                      <span className="block text-sm font-medium">{e.l}</span>
                      <span className="block text-xs text-ink-3">{e.d}</span>
                    </label>
                  ))}
                </div>
                {entity === "opening" && <p className="mt-2 text-xs text-warning">Import items and warehouses first; opening stock posts an “opening” movement dated at go-live.</p>}
              </div>
              <div className="flex justify-between">
                <Button variant="link" onClick={template}><Download /> Download template</Button>
                <Button variant="primary" onClick={() => setStep(1)}>Continue</Button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="p-5">
              <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label="Import file" accept={source === "tally" ? ".xml" : ".xlsx,.csv"} onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} />
              <button
                onClick={() => input.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void read(f); }}
                disabled={uploading}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-surface-2 px-6 py-14 text-center transition-colors hover:border-primary-500 hover:bg-primary-50/40"
              >
                {uploading ? <Loader2 className="size-8 animate-spin text-primary-600" /> : <FileUp className="size-8 text-primary-600" />}
                <span className="text-sm font-medium">{uploading ? "Reading file…" : `Drop your ${source === "tally" ? "Tally XML" : "Excel / CSV"} file here, or click to choose`}</span>
                <span className="text-xs text-ink-3">Max 10 MB · first sheet is read · header row auto-detected</span>
              </button>
            </div>
          )}

          {step === 2 && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
                <div className="text-sm"><span className="font-medium">{file}</span> <span className="text-ink-3">· {rows.length} rows · {headers.length} columns</span></div>
                <span className="flex items-center gap-1.5 text-xs text-progress"><Sparkles className="size-3.5" /> Smart mapping suggested {suggested.filter((c) => c.field).length} of {headers.length}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-surface-2 text-xs text-ink-2">
                    <tr>{["Column in your file", "Sample", "Maps to", "Confidence"].map((h) => <th key={h} className="px-5 py-2 text-left font-semibold">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {headers.map((h, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="px-5 py-2 font-medium">{h}</td>
                        <td className="max-w-56 truncate px-5 py-2 font-mono text-xs text-ink-2">{rows.find((r) => r.cells[i]?.trim())?.cells[i]}</td>
                        <td className="w-64 px-5 py-2">
                          <Select aria-label={`Map ${h}`} value={mapping[i] ?? ""} onChange={(e) => setMapping((m) => m.map((x, n) => (n === i ? e.target.value : x)))}>
                            <option value="">— Skip column —</option>
                            {fields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.required ? " *" : ""}</option>)}
                          </Select>
                        </td>
                        <td className="px-5 py-2">
                          {mapping[i] && mapping[i] === suggested[i]?.field ? (
                            <Badge tone={suggested[i].confidence >= 85 ? "success" : "warning"}>{suggested[i].confidence}% {suggested[i].confidence >= 85 ? "match" : "check"}</Badge>
                          ) : mapping[i] ? <Badge tone="info">Manual</Badge> : <span className="text-xs text-ink-3">Skipped</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between border-t border-line px-5 py-3">
                <Button onClick={() => setStep(1)}>Back</Button>
                <Button variant="primary" onClick={validate}>Check {rows.length} rows</Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div>
              <div className="grid grid-cols-3 border-b border-line">
                <Stat n={checked?.ready.length ?? 0} l="Ready" tone="text-success" />
                <Stat n={errs.filter((e) => e.kind === "warning").length} l="Warnings (will import)" tone="text-warning" />
                <Stat n={checked?.skipped ?? 0} l="Rows with errors (will be skipped)" tone="text-danger" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-surface-2 text-xs text-ink-2">
                    <tr>{["Row", "Field", "Value", "Issue"].map((h) => <th key={h} className="px-5 py-2 text-left font-semibold">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {errs.slice(0, 200).map((e, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="tabular px-5 py-2">{e.row}</td>
                        <td className="px-5 py-2">{e.field}</td>
                        <td className="px-5 py-2 font-mono text-xs">{e.value}</td>
                        <td className="px-5 py-2">
                          <span className={cn("flex items-start gap-1.5", e.kind === "error" ? "text-danger" : "text-warning")}>
                            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{e.error}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap justify-between gap-2 border-t border-line px-5 py-3">
                <div className="flex gap-2">
                  <Button disabled={progress !== null} onClick={() => setStep(2)}>Back to mapping</Button>
                  <Button onClick={downloadErrors}><Download /> Error report</Button>
                </div>
                <Button variant="primary" onClick={() => void commit()} disabled={progress !== null || !checked?.ready.length}>
                  {progress !== null && <Loader2 className="animate-spin" />} {progress !== null ? `Saving ${progress} of ${checked?.ready.length}` : `Import ${checked?.ready.length ?? 0} rows`}
                </Button>
              </div>
            </div>
          )}

          {step === 4 && result && (
            <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
              {result.failed.length ? <AlertTriangle className="size-10 text-warning" /> : <CheckCircle2 className="size-10 text-success" />}
              <h2 className="text-lg font-semibold">{result.failed.length ? "Import finished with problems" : "Import complete"}</h2>
              <p className="text-sm text-ink-2">
                {result.saved} saved · {checked?.skipped ?? 0} skipped{result.failed.length ? ` · ${result.failed.length} not saved` : ""}{result.already ? ` · ${result.already} already loaded earlier` : ""}
              </p>
              {result.failed.slice(0, 5).map((f) => <p key={f.row} className="text-xs text-danger">Row {f.row}: {f.error}</p>)}
              <div className="mt-3 flex gap-2">
                <Button onClick={downloadErrors}><Download /> Skipped rows</Button>
                <Button variant="primary" onClick={reset}>Import more</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </SettingsShell>
  );
}

function Stat({ n, l, tone }: { n: number; l: string; tone: string }) {
  return (
    <div className="border-r border-line p-4 last:border-r-0">
      <div className={cn("tabular text-2xl font-semibold", tone)}>{n}</div>
      <div className="text-xs text-ink-3">{l}</div>
    </div>
  );
}
