// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { formatAmount, signedAmount } from "./format-amount";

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
