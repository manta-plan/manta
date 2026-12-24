// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { formatAmount, signedAmount, tooltipAmount } from "../format-amount";

describe("formatAmount", () => {
  it("keeps three significant digits below one", () => {
    expect(formatAmount(0.123456)).toBe("0.123");
    expect(formatAmount(0.0123456)).toBe("0.0123");
  });

  it("rounds larger amounts to one decimal", () => {
    expect(formatAmount(1234.56)).toBe("1,234.6");
  });

  it("reads a negligible amount as about zero, not as a string of zeros", () => {
    expect(formatAmount(0.000000536)).toBe("≈0");
    expect(formatAmount(-0.0004)).toBe("≈0");
  });

  it("rounds a full-precision value only for display", () => {
    expect(formatAmount(3.0949271)).toBe("3.1");
    expect(formatAmount(0.3214567)).toBe("0.321");
    expect(formatAmount(1234.5678)).toBe("1,234.6");
  });

  it("keeps an exact zero as zero", () => {
    expect(formatAmount(0)).toBe("0");
    expect(formatAmount(-0), "a negative zero has no sign").toBe("0");
  });

  it.each([
    0.001, 0.00100001, 0.0123456, 0.1005, 0.123456, 0.3214567, 0.5, 0.999, 0.9995, -0.001, -0.5,
    -0.99951,
  ])("prints %s below one as toLocaleString does with three significant digits", (value) => {
    expect(formatAmount(value), "the shared formatter prints what toLocaleString printed").toBe(
      value.toLocaleString(undefined, { maximumSignificantDigits: 3 }),
    );
  });

  it.each([
    1,
    -1,
    1.04,
    1.05,
    1.95,
    2.5,
    42,
    999.95,
    1000,
    1234.56,
    -1234.56,
    1e6,
    123456789.987,
    1e15,
    1e21,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_VALUE,
    NaN,
    Infinity,
    -Infinity,
  ])("prints %s as toLocaleString does with one decimal", (value) => {
    expect(formatAmount(value), "the shared formatter prints what toLocaleString printed").toBe(
      value.toLocaleString(undefined, { maximumFractionDigits: 1 }),
    );
  });

  it("prints a value that is not finite as the locale writes it", () => {
    expect(formatAmount(NaN)).toBe("NaN");
    expect(formatAmount(Infinity)).toBe("∞");
    expect(formatAmount(-Infinity)).toBe("-∞");
  });
});

describe("signedAmount", () => {
  it("shows the sign, with a true minus", () => {
    expect(signedAmount(2)).toBe("+2");
    expect(signedAmount(-2.5)).toBe("−2.5");
  });

  it("shows no sign on zero", () => {
    expect(signedAmount(0)).toBe("0");
  });

  it("reads a negligible amount as about zero without a sign", () => {
    expect(signedAmount(-0.000000536)).toBe("≈0");
  });
});

describe("tooltipAmount", () => {
  it("rounds a full-precision value for display and adds its unit", () => {
    expect(tooltipAmount(52.123456789, "EUR/MWh")).toBe("52.1 EUR/MWh");
    expect(tooltipAmount(0.321966, "MW")).toBe("0.322 MW");
    expect(tooltipAmount(0, "MW"), "a zero is a value, not a missing one").toBe("0 MW");
  });

  it("shows a missing value as a dash", () => {
    expect(tooltipAmount(null, "MW")).toBe("—");
    expect(tooltipAmount(undefined, "MW")).toBe("—");
  });
});
