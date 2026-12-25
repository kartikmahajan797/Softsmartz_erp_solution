/*
 * Small .xlsx reader and writer: first sheet, plain values. Enough for report export and data import
 * without adding a spreadsheet library. Uses the browser's own DecompressionStream to read.
 */

export type Cell = string | number | null | undefined;

const enc = new TextEncoder();
const dec = new TextDecoder();
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip with stored (uncompressed) entries. */
function zip(files: [string, string][]) {
  const parts: Uint8Array[] = [];
  const dir: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const head = new DataView(new ArrayBuffer(30));
    const cen = new DataView(new ArrayBuffer(46));
    const crc = crc32(d);
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(12, 0x21, true);
    head.setUint32(14, crc, true); head.setUint32(18, d.length, true); head.setUint32(22, d.length, true); head.setUint16(26, n.length, true);
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, d.length, true); cen.setUint32(24, d.length, true); cen.setUint16(28, n.length, true); cen.setUint32(42, offset, true);
    parts.push(new Uint8Array(head.buffer), n, d);
    dir.push(new Uint8Array(cen.buffer), n);
    offset += 30 + n.length + d.length;
  }
  const size = dir.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...dir, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

export function writeXlsx(rows: Cell[][], sheet = "Sheet1") {
  const body = rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => {
    if (v === null || v === undefined || v === "") return "";
    const ref = `${colName(x)}${y + 1}`;
    const style = y === 0 ? ' s="1"' : "";
    return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}"${style}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
  }).join("")}</row>`).join("");
  const width = Math.max(1, ...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, x) => `<col min="${x + 1}" max="${x + 1}" width="${Math.min(50, Math.max(10, ...rows.slice(0, 200).map((r) => String(r[x] ?? "").length + 2)))}" customWidth="1"/>`).join("");
  const x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  return zip([
    ["[Content_Types].xml", `${x}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/></Types>`],
    ["_rels/.rels", `${x}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${x}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${esc(sheet.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${x}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${x}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${x}<worksheet xmlns="${main}"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`],
  ]);
}

export function saveFile(name: string, data: Uint8Array | string, type: string) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const downloadXlsx = (name: string, rows: Cell[][], sheet?: string) =>
  saveFile(name, writeXlsx(rows, sheet), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

const MAX_UNZIPPED = 60_000_000;
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a valid .xlsx file");
  const files = new Map<string, string>();
  let total = 0;
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    const local = v.getUint32(p + 42, true);
    if (wanted(name)) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = new Uint8Array(buf, start, size);
      const chunks: Uint8Array[] = [];
      const reader = (method === 0 ? new Blob([raw]).stream() : new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        total += r.value.length;
        if (total > MAX_UNZIPPED) throw new Error("This file is too large to read");
        chunks.push(r.value);
      }
      files.set(name, await new Blob(chunks as BlobPart[]).text());
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

const unesc = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" } as Record<string, string>)[n.toLowerCase()]));
const textOf = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");

/** Rows of the first sheet, every cell as text. */
export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const f = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const rid = /<sheet\s[^>]*r:id="([^"]+)"/.exec(f.get("xl/workbook.xml") ?? "")?.[1];
  const relTag = [...(f.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`));
  const target = /Target="([^"]+)"/.exec(relTag ?? "")?.[1]?.replace(/^\/?(xl\/)?/, "xl/");
  const sheet = f.get(target ?? "xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("No sheet found in this file");
  const shared = [...(f.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rows: string[][] = [];
  for (const r of sheet.matchAll(/<row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    // Empty rows may be left out of the file; keep row numbers matching what the user sees.
    const at = Number(/\br="(\d+)"/.exec(r[1] ?? "")?.[1] ?? rows.length + 1);
    while (rows.length < at - 1 && rows.length < 100_000) rows.push([]);
    for (const c of (r[2] ?? "").matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c[1] ?? "")?.[1];
      const x = ref ? [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
      const type = /\bt="(\w+)"/.exec(c[1] ?? "")?.[1];
      const value = unesc(/<v>([\s\S]*?)<\/v>/.exec(c[2] ?? "")?.[1] ?? "");
      if (x > 500) continue;
      while (row.length < x) row.push("");
      row[x] = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? textOf(c[2] ?? "") : value;
    }
    rows.push(row);
  }
  return rows;
}

export function readCsv(text: string): string[][] {
  const src = text.replace(/^\ufeff/, "");
  const first = src.slice(0, src.search(/\r?\n|$/));
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows;
}
