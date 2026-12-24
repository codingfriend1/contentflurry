/*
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
