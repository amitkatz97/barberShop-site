/**
 * F4: שם הלקוח. מודול קטן ונפרד, כי הוא רץ גם בדפדפן (בדיקה ב-blur בשלב 3) וגם בשרת.
 */

export const NAME_MIN = 2;
export const NAME_MAX = 50;

export type NameResult = { ok: true; name: string } | { ok: false; error: string };

/** מנקה ובודק שם: בלי תווי בקרה וכיווניות, רווחים מאוחדים, 2–50 תווים, לפחות אות אחת. */
export function normalizeName(raw: string): NameResult {
  const name = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "") return { ok: false, error: "צריך למלא שם." };
  const len = [...name].length;
  if (len < NAME_MIN) return { ok: false, error: `השם קצר מדי. צריך לפחות ${NAME_MIN} תווים.` };
  if (len > NAME_MAX) return { ok: false, error: `השם ארוך מדי. אפשר עד ${NAME_MAX} תווים.` };
  if (!/\p{L}/u.test(name)) return { ok: false, error: "השם צריך להכיל אותיות." };
  return { ok: true, name };
}

