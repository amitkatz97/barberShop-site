import { describe, expect, it } from "vitest";
import { formatLocalMobile, normalizeIsraeliMobile, PHONE_ERRORS } from "../src/lib/phone";
import { NAME_MAX, normalizeName } from "../src/lib/customer-name";

describe("טלפון נייד ישראלי (F4)", () => {
  it.each([
    ["050-1234567", "+972501234567"],
    ["0501234567", "+972501234567"],
    ["050 123 4567", "+972501234567"],
    ["  052-123-45-67 ", "+972521234567"],
    ["(054)1234567", "+972541234567"],
    ["058.123.4567", "+972581234567"],
    ["+972501234567", "+972501234567"],
    ["+972-50-123-4567", "+972501234567"],
    ["+972 50 1234567", "+972501234567"],
    ["+972 0501234567", "+972501234567"],
    ["972501234567", "+972501234567"],
    ["00972501234567", "+972501234567"],
    ["\u200e050-1234567\u200e", "+972501234567"],
    ["٠٥٠١٢٣٤٥٦٧", "+972501234567"],
  ])("%s → %s", (input, e164) => {
    expect(normalizeIsraeliMobile(input)).toEqual({ ok: true, e164 });
  });

  it.each([
    ["02-6234567", "not_mobile"],
    ["03-1234567", "not_mobile"],
    ["04 8123456", "not_mobile"],
    ["08-9123456", "not_mobile"],
    ["09-7654321", "not_mobile"],
    ["077-1234567", "not_mobile"],
    ["+97221234567", "not_mobile"],
    ["050123456", "invalid"],
    ["05012345678", "invalid"],
    ["5012345678", "invalid"],
    ["+1 212 555 1234", "invalid"],
    ["+44 7700 900123", "invalid"],
    ["050-123456a", "invalid"],
    ["050+1234567", "invalid"],
    ["<script>", "invalid"],
    ["0".repeat(40), "invalid"],
    ["", "empty"],
    ["   ", "empty"],
  ])("%s נדחה (%s)", (input, error) => {
    expect(normalizeIsraeliMobile(input)).toEqual({ ok: false, error });
  });

  it("הודעת שגיאה ברורה לכל סוג", () => {
    expect(PHONE_ERRORS.invalid).toContain("05");
    expect(PHONE_ERRORS.not_mobile).toContain("נייד");
  });

  it("תצוגה מקומית", () => {
    expect(formatLocalMobile("+972501234567")).toBe("050-1234567");
  });
});

describe("שם (F4)", () => {
  it("מנקה רווחים ותווי כיווניות", () => {
    expect(normalizeName("  ישראל   ישראלי \u202e ")).toEqual({ ok: true, name: "ישראל ישראלי" });
    expect(normalizeName("Dana")).toEqual({ ok: true, name: "Dana" });
  });

  it("חובה, 2–50 תווים, לפחות אות אחת", () => {
    expect(normalizeName("").ok).toBe(false);
    expect(normalizeName(" ").ok).toBe(false);
    expect(normalizeName("א").ok).toBe(false);
    expect(normalizeName("אב").ok).toBe(true);
    expect(normalizeName("א".repeat(NAME_MAX)).ok).toBe(true);
    expect(normalizeName("א".repeat(NAME_MAX + 1)).ok).toBe(false);
    expect(normalizeName("12345").ok).toBe(false);
  });
});
