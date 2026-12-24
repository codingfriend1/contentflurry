import type { FieldDef } from "../schema/define.ts";

/*
 * Values shown to people. Code in a sandbox loads this file too, so it imports only types.
 *
 * Amounts of money (D-210). They're saved as whole numbers of the currency's smallest unit, such as
 * cents, so adding them up never goes wrong the way 0.1 + 0.2 does.
 */

/** Why this can't be a currency, or null. Currencies are three capital letters, such as USD. */
export function currencyProblem(currency: unknown): string | null {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency))
    return "use a currency's three capital letters, such as USD or EUR";
  return Intl.supportedValuesOf("currency").includes(currency)
    ? null
    : `“${currency}” isn't a currency, such as USD or EUR`;
}

// Themes run where there's no Intl, so these are written out. Most currencies have 2 digits.
const noDigits = new Set(
  "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" "),
);
const threeDigits = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));
const symbols: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  INR: "₹",
  KRW: "₩",
  ILS: "₪",
  NGN: "₦",
  PHP: "₱",
  VND: "₫",
  CAD: "CA$",
  AUD: "A$",
  NZD: "NZ$",
  MXN: "MX$",
  BRL: "R$",
  CNY: "CN¥",
  HKD: "HK$",
};

/** How many digits come after the point: 2 for USD, 0 for JPY. */
export function moneyDigits(currency: string): number {
  return noDigits.has(currency) ? 0 : threeDigits.has(currency) ? 3 : 2;
}

/** An amount for people to read, such as `formatMoney(1250, "USD")` → `$12.50`, or `$12` when whole. */
export function formatMoney(amount: number, currency: string): string {
  const digits = moneyDigits(currency);
  const whole = Math.trunc(Math.abs(amount) / 10 ** digits);
  const part = Math.abs(amount) % 10 ** digits;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const number = part ? `${grouped}.${String(part).padStart(digits, "0")}` : grouped;
  const symbol = symbols[currency];
  return `${amount < 0 ? "-" : ""}${symbol ?? `${currency} `}${number}`;
}

/** As someone would type it, without the symbol: 1250 → "12.50". */
export function moneyText(amount: number, currency: string): string {
  const digits = moneyDigits(currency);
  return (amount / 10 ** digits).toFixed(digits);
}

/**
 * What someone typed, such as "12.50", "$12.50" or "1,250", in the smallest unit: 1250. Null when it
 * isn't an amount, or has more digits after the point than the currency does.
 */
export function moneyFromText(text: string, currency: string): number | null {
  const digits = moneyDigits(currency);
  const plain = text.replace(/[\s,]/g, "").replace(/^[^\d.-]+/, "");
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(plain);
  if (!match || (!match[2] && !match[3])) return null;
  const [, sign, whole = "", part = ""] = match;
  if (part.length > digits) return null;
  const amount = Number(whole || "0") * 10 ** digits + Number(part.padEnd(digits, "0") || "0");
  return Number.isSafeInteger(amount) ? (sign ? -amount : amount) : null;
}

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** How a day is written, and when the zone's offset from UTC changed: `[from ms, minutes]`, oldest first. */
export interface DateStyle {
  style?: string;
  changes?: readonly (readonly [number, number])[];
}

/**
 * A day, such as "March 4, 2026", in the style given. Code in a sandbox may have no Intl, so the
 * offsets come in and the date is built by hand.
 */
export function formatDate(iso: unknown, { style, changes = [] }: DateStyle = {}): string {
  if (typeof iso !== "string") return "";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const offset = (changes.findLast(([from]) => from <= at) ?? changes[0])?.[1] ?? 0;
  const d = new Date(at + offset * 60_000);
  const [day, month, year] = [d.getUTCDate(), months[d.getUTCMonth()] ?? "", d.getUTCFullYear()];
  switch (style) {
    case "31 December 2026":
      return `${day} ${month} ${year}`;
    case "Dec 31, 2026":
      return `${month.slice(0, 3)} ${day}, ${year}`;
    case "31 Dec 2026":
      return `${day} ${month.slice(0, 3)} ${year}`;
    case "2026-12-31":
      return d.toISOString().slice(0, 10);
    default:
      return `${month} ${day}, ${year}`;
  }
}

/**
 * What a field holds, for people to read: an amount in its currency, a day, a choice's words, yes or
 * no. Empty when there's nothing. A value the field doesn't describe is shown as it is.
 */
export function format(field: FieldDef, value: unknown, dates: DateStyle = {}): string {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.map((v) => format(field, v, dates)).join(", ");
  switch (field.kind) {
    case "number":
      return field.currency && typeof value === "number"
        ? formatMoney(value, field.currency)
        : String(value);
    case "datetime":
      return formatDate(value, dates);
    case "choice":
      return field.choices[String(value)] ?? String(value);
    case "boolean":
      return value === true ? "Yes" : value === false ? "No" : String(value);
    case "richText":
    case "json":
      return typeof value === "string" ? value : "";
    default:
      return String(value);
  }
}
