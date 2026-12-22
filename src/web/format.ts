// Display formatting. Amounts are integers in minor units (cents) everywhere in the API.
let currency = "USD";
export const setCurrency = (c: string) => { currency = c; };
export const getCurrency = () => currency;

export function money(minor: number | null | undefined, opts: { compact?: boolean; cur?: string } = {}) {
  if (minor === null || minor === undefined) return "—";
  const v = minor / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: opts.cur ?? currency,
    ...(opts.compact && Math.abs(v) >= 10_000 ? { notation: "compact", maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }),
  }).format(v);
}

/** Micro-dollars (AI cost) to a readable amount: cents matter here. */
export function usd(micros: number | null | undefined) {
  if (micros === null || micros === undefined) return "not priced";
  const v = micros / 1_000_000;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: v < 1 ? 4 : 2, maximumFractionDigits: v < 1 ? 4 : 2 }).format(v);
}

export const pct = (x: number | null | undefined, digits = 0) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(digits)}%`);
export const num = (n: number) => new Intl.NumberFormat("en-US").format(n);

export function date(iso: string | null | undefined, withYear = false) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear || d.getUTCFullYear() !== new Date().getUTCFullYear() ? { year: "numeric" } : {}), timeZone: "UTC" });
}
export function dateTime(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
export function ago(iso: string | null | undefined) {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? "yesterday" : d < 45 ? `${d} days ago` : date(iso);
}
export const todayIso = () => new Date().toISOString().slice(0, 10);
export const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
export const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
export const toMinor = (s: string) => Math.round(Number(s.replace(/[^\d.]/g, "")) * 100);

/** "1 deal", "3 deals", "1 company", "2 companies". */
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
