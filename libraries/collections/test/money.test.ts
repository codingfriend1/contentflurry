import { describe, expect, it } from "vitest";
import { currencyProblem, formatMoney, moneyFromText, moneyText } from "../src/formats/money.ts";

describe("money", () => {
  it("reads what people type, in the currency's smallest unit", () => {
    expect(moneyFromText("12.50", "USD")).toBe(1250);
    expect(moneyFromText("$1,234.5", "USD")).toBe(123450);
    expect(moneyFromText("12", "USD")).toBe(1200);
    expect(moneyFromText(".5", "USD")).toBe(50);
    expect(moneyFromText("-3.25", "USD")).toBe(-325);
    expect(moneyFromText("500", "JPY")).toBe(500);
    expect(moneyFromText("1.234", "KWD")).toBe(1234);
    // More digits than the currency has, or not an amount at all.
    expect(moneyFromText("12.505", "USD")).toBeNull();
    expect(moneyFromText("5.5", "JPY")).toBeNull();
    expect(moneyFromText("twelve", "USD")).toBeNull();
    expect(moneyFromText("", "USD")).toBeNull();
  });

  it("writes it back for people to read", () => {
    expect(moneyText(1250, "USD")).toBe("12.50");
    expect(moneyText(500, "JPY")).toBe("500");
    expect(formatMoney(1250, "USD")).toBe("$12.50");
    expect(formatMoney(1200, "USD")).toBe("$12");
    expect(formatMoney(500, "JPY")).toBe("¥500");
    expect(formatMoney(123456789, "EUR")).toBe("€1,234,567.89");
    expect(formatMoney(-5, "USD")).toBe("-$0.05");
    expect(formatMoney(1234, "KWD")).toBe("KWD 1.234");
    expect(formatMoney(1250, "CHF")).toBe("CHF 12.50");
  });

  it("knows a currency from a mistake", () => {
    expect(currencyProblem("USD")).toBeNull();
    expect(currencyProblem("usd")).toMatch(/three capital letters/);
    expect(currencyProblem("ZZZ")).toMatch(/isn't a currency/);
    expect(currencyProblem(12)).toMatch(/three capital letters/);
  });
});
