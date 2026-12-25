/*
 * Real wall clock for the super-admin console (the tenant ERP uses TODAY in lib/utils, which is fixed for demo sign-ins).
 * Values are local dates/times in the same "YYYY-MM-DD" / "YYYY-MM-DDTHH:mm:ss" shape the app already uses.
 */

const pad = (n: number) => String(n).padStart(2, "0");

export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localDateTime = (d = new Date()) => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Today's date when the console was loaded. */
export const TODAY = localDate();
/** Current time when the console was loaded. */
export const NOW = localDateTime();

/** Billing period label such as "Dec 2026"; offset in months from the current month. */
export function periodLabel(offset = 0, d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  return x.toLocaleString("en-IN", { month: "short", year: "numeric" });
}

/** First day of the current month, "YYYY-MM-01". */
export const monthStart = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;

/** Indian financial year label, e.g. "2026-27". */
export function fyLabel(d = new Date()) {
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Greeting for the current time of day. */
export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Add days to a "YYYY-MM-DD" date. */
export function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return localDate(d);
}
