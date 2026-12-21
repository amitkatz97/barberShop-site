/**
 * F4: טלפון נייד ישראלי. מתקבל בכל צורה נפוצה, ונשמר בפורמט E.164: +9725XXXXXXXX.
 *
 * מתקבל: 050-1234567, 0501234567, 050 123 4567, (050)1234567, +972501234567, +972-50-123-4567,
 * 972501234567, 00972501234567, וגם +972 0501234567 (אפס מיותר אחרי הקידומת). ספרות ערביות-הודיות מומרות.
 * נדחה: קווי (02/03/04/08/09), VoIP (07X), מספר קצר/ארוך, אותיות, מספרים לא ישראליים.
 */

export type PhoneError = "empty" | "invalid" | "not_mobile";

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: PhoneError };

/** אורך מקסימלי של הקלט לפני ניקוי (מונע עבודה על קלט ענק). */
export const MAX_PHONE_INPUT = 30;

export function normalizeIsraeliMobile(raw: string): PhoneResult {
  const input = String(raw ?? "")
    // ספרות ערביות-הודיות ופרסיות → 0-9
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .trim();
  if (input === "") return { ok: false, error: "empty" };
  if (input.length > MAX_PHONE_INPUT) return { ok: false, error: "invalid" };
  // רק ספרות, + בהתחלה, ומפרידים נפוצים (רווח, מקף, נקודה, סוגריים, סימני כיווניות)
  if (!/^\+?[\d\s\-.()\u200e\u200f\u202a-\u202e]+$/.test(input)) return { ok: false, error: "invalid" };
  const plus = input.startsWith("+");
  let digits = input.replace(/\D/g, "");

  // קידומת בינלאומית → מקומי (0XXXXXXXXX)
  if (plus || digits.startsWith("00972") || (digits.startsWith("972") && digits.length >= 11)) {
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (!digits.startsWith("972")) return { ok: false, error: "invalid" }; // מספר לא ישראלי
    digits = digits.slice(3);
    if (!digits.startsWith("0")) digits = `0${digits}`;
  }

  if (/^05\d{8}$/.test(digits)) return { ok: true, e164: `+972${digits.slice(1)}` };
  // מספר ישראלי תקין שאינו נייד: קווי (0X + 7 ספרות) או 07X (10 ספרות)
  if (/^0[2-46-9]\d{7}$/.test(digits) || /^07\d{8}$/.test(digits)) return { ok: false, error: "not_mobile" };
  return { ok: false, error: "invalid" };
}

/** +972501234567 → "050-1234567" (לתצוגה). */
export function formatLocalMobile(e164: string): string {
  const m = /^\+972(5\d)(\d{7})$/.exec(e164);
  return m ? `0${m[1]}-${m[2]}` : e164;
}

export const PHONE_ERRORS: Record<PhoneError, string> = {
  empty: "צריך למלא מספר טלפון נייד.",
  invalid: "מספר טלפון צריך להתחיל ב-05 ולהכיל 10 ספרות, למשל 050-1234567.",
  not_mobile: "צריך מספר נייד (מתחיל ב-05), כדי שנוכל לשלוח אליו SMS עם אישור התור.",
};
