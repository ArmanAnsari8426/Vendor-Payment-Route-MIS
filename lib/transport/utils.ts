import { Company, MisTransaction } from "./types";

export const money = (n: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(n || 0));

export const norm = (s: unknown): string =>
  String(vUnwrap(s) ?? "").replace(/\s+/g, " ").trim();

export function vUnwrap(v: unknown): unknown {
  if (v && typeof v === "object") {
    if ("result" in (v as Record<string, unknown>)) return (v as { result: unknown }).result;
    if ("text" in (v as Record<string, unknown>)) return (v as { text: unknown }).text;
    if ("richText" in (v as Record<string, unknown>) && Array.isArray((v as { richText: { text: string }[] }).richText)) {
      return (v as { richText: { text: string }[] }).richText.map((x) => x.text).join("");
    }
  }
  return v;
}

export const str = (v: unknown): string => norm(vUnwrap(v));

export const keyName = (s: string): string =>
  norm(s).toLowerCase().replace(/[^a-z0-9]/g, "");

export const keyReg = (s: string): string =>
  norm(s).toUpperCase().replace(/[^A-Z0-9]/g, "");

export function extractLast4Digits(reg: string | null | undefined): string {
  const cleaned = keyReg(reg || "");
  if (cleaned.length < 4) return "";
  const m = cleaned.match(/(\d{4})$/);
  return m ? m[1] : "";
}

export function num(v: unknown): number {
  const unwrapped = vUnwrap(v);
  if (typeof unwrapped === "number") return Number.isFinite(unwrapped) ? unwrapped : 0;
  const n = Number(str(unwrapped).replace(/[₹,\s]/g, "").replace(/[()]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function numOrNaN(v: unknown): number {
  const unwrapped = vUnwrap(v);
  if (typeof unwrapped === "number") return unwrapped;
  const s = str(unwrapped).replace(/[₹,\s]/g, "").replace(/[()]/g, "");
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function timeText(v: unknown): string | null {
  const x = vUnwrap(v);
  if (x instanceof Date && !Number.isNaN(x.getTime())) {
    return `${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`;
  }
  if (typeof x === "number" && x >= 0 && x < 1) {
    const mins = Math.round(x * 1440);
    return `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  }
  return str(x) || null;
}

export function dateISO(v: unknown): string | null {
  const x = vUnwrap(v);
  if (x instanceof Date && !Number.isNaN(x.getTime())) {
    // ExcelJS serial dates sit at UTC midnight; JS Date(str) in local timezone can sit at 18:30Z in IST.
    if (x.getUTCHours() === 0 && x.getUTCMinutes() === 0 && x.getUTCSeconds() === 0) {
      return x.toISOString().slice(0, 10);
    }
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  }
  if (typeof x === "number" && x > 20000) {
    return new Date(Date.UTC(1899, 11, 30) + x * 86400000).toISOString().slice(0, 10);
  }
  const s = str(x);
  if (!s) return null;
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]): void {
  const esc = (cell: string | number | null | undefined) => {
    const text = String(cell ?? "");
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function dateLabel(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(`${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-IN");
}

const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function monthKeyFrom(v: unknown, fallback = ""): string {
  const s = str(v).replace(/^month\s+of\s+/i, "");
  if (!s) return fallback;
  const isoMonth = s.match(/\b(20\d{2})[-/](\d{1,2})\b/);
  if (isoMonth) {
    const mm = Number(isoMonth[2]);
    if (mm >= 1 && mm <= 12) return `${isoMonth[1]}-${String(mm).padStart(2, "0")}`;
  }
  const m = s.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[- /.,']*(\d{2,4})\b/i);
  if (m) {
    const idx = MONTHS_SHORT.indexOf(m[1].slice(0, 3).toLowerCase());
    if (idx >= 0) {
      const yrNum = Number(m[2]);
      const yr = yrNum < 100 ? 2000 + yrNum : yrNum;
      return `${yr}-${String(idx + 1).padStart(2, "0")}`;
    }
  }
  const mmYyyy = s.match(/\b(0?[1-9]|1[0-2])[-/](20\d{2})\b/);
  if (mmYyyy) {
    return `${mmYyyy[2]}-${mmYyyy[1].padStart(2, "0")}`;
  }
  const d = dateISO(v);
  if (d) return d.slice(0, 7);
  return fallback;
}

/**
 * Extracts explicit month mentions from free text (description, remarks, month_label).
 * Returns exact YYYY-MM when year is known, or monthIndex (1..12) when only month name is mentioned.
 */
export function extractMonthMention(
  text: string,
  txDate: string
): { exactMonthKey: string | null; monthNumberOnly: number | null; evidence: string | null } {
  const s = norm(text);
  if (!s) return { exactMonthKey: null, monthNumberOnly: null, evidence: null };

  const exact = monthKeyFrom(s, "");
  if (exact && /^\d{4}-\d{2}$/.test(exact)) {
    return { exactMonthKey: exact, monthNumberOnly: null, evidence: `Explicit month "${exact}"` };
  }

  const mWord = s.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i);
  if (mWord) {
    const idx = MONTHS_SHORT.indexOf(mWord[1].slice(0, 3).toLowerCase());
    if (idx >= 0) {
      const txYear = Number((txDate || "").slice(0, 4));
      const txMonth = Number((txDate || "").slice(5, 7));
      const mentionedMonth = idx + 1;
      // Only infer year when txYear is valid and mentioned month is within plausible billing window (same/previous year for Dec paid in Jan)
      if (Number.isFinite(txYear) && txYear >= 2000) {
        const inferredYear = mentionedMonth > txMonth + 1 ? txYear - 1 : txYear;
        return {
          exactMonthKey: null,
          monthNumberOnly: mentionedMonth,
          evidence: `Month name "${mWord[0]}" (candidate ${inferredYear}-${String(mentionedMonth).padStart(2, "0")})`,
        };
      }
      return { exactMonthKey: null, monthNumberOnly: mentionedMonth, evidence: `Month name "${mWord[0]}"` };
    }
  }
  return { exactMonthKey: null, monthNumberOnly: null, evidence: null };
}

export function monthLabel(k: string): string {
  if (!k) return "—";
  const [y, m] = k.split("-").map(Number);
  return Number.isFinite(y + m) && m >= 1 && m <= 12
    ? new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" })
    : k;
}

export function prevMonthKey(k: string): string {
  const [y, m] = k.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return "";
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function monthsDiff(laterMonth: string, earlierMonth: string): number {
  const [y1, m1] = laterMonth.split("-").map(Number);
  const [y2, m2] = earlierMonth.split("-").map(Number);
  if (!Number.isFinite(y1 + m1 + y2 + m2)) return 999;
  return (y1 - y2) * 12 + (m1 - m2);
}

export const DEFAULT_SOURCE_COMPANY_MAP: Record<string, string> = {
  "Knack-Mohali": "KNACK",
  SouthSquare: "SOUTHSQ",
  "Crystal-Mohali": "CRYSTAL",
  "Telus-Mohali": "TELUS",
  "Skysun- Mohali": "SKYSUN",
  "Skysun- Mohali ": "SKYSUN",
  "Coronis-Mohali": "CORONIS",
};

export function companyCodeFromText(text: string, companies: Company[] = []): string {
  const trimmed = norm(text);
  if (!trimmed) return "";
  if (DEFAULT_SOURCE_COMPANY_MAP[trimmed]) return DEFAULT_SOURCE_COMPANY_MAP[trimmed];

  const n = keyName(trimmed);
  for (const c of companies) {
    const codeKey = keyName(c.code);
    const nameKey = keyName(c.name);
    if (codeKey && (n === codeKey || (codeKey.length >= 3 && n.includes(codeKey)))) return c.code;
    if (nameKey && (n === nameKey || (nameKey.length >= 4 && n.includes(nameKey)))) return c.code;
  }

  if (n.includes("southsquare") || n.includes("southsquar") || n.includes("southsq")) return "SOUTHSQ";
  if (n.includes("knack")) return "KNACK";
  if (n.includes("crystal")) return "CRYSTAL";
  if (n.includes("telus")) return "TELUS";
  if (n.includes("skysun")) return "SKYSUN";
  if (n.includes("coronis")) return "CORONIS";
  if (/\btp\b/i.test(trimmed) || n.startsWith("tp")) return "TP";
  return "";
}

const NOISE_TOKENS = new Set([
  "mr", "mrs", "ms", "shri", "md", "mohd", "mohammed", "muhammad",
  "travels", "travel", "transport", "transports", "cab", "cabs", "motors", "enterprises", "enterprise", "co", "pvt", "ltd",
]);

export function significantTokens(name: string): string[] {
  const words = norm(name)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !NOISE_TOKENS.has(w));
  return [...new Set(words)];
}

export function extractReference(tx: MisTransaction): string {
  if (tx.cheque_no && norm(tx.cheque_no)) return norm(tx.cheque_no);
  const text = `${tx.description || ""} ${tx.remarks || ""}`;
  const utr = text.match(/\b(?:UTR|IMPS|NEFT|RTGS|UPI|REF|CHQ|TXN)[-: /#]*([A-Z0-9]{6,22})\b/i);
  if (utr) return `${utr[0].trim()}`;
  return tx.tax_id ? norm(tx.tax_id) : "—";
}

export async function sha256(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function formatRouteLabel(parts: {
  trip_direction?: string | null;
  office?: string | null;
  landmark?: string | null;
  billing_zone?: string | null;
  shift?: string | null;
}): string {
  const items = [
    parts.trip_direction,
    parts.office,
    parts.landmark,
    parts.billing_zone,
    parts.shift ? `Shift ${parts.shift}` : null,
  ].filter((x) => x && norm(x));
  return items.length ? items.join(" · ") : "—";
}
