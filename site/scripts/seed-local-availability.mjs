// נתוני דוגמה לבדיקה ידנית של שלבי ההזמנה (F2/F3) – ב-D1 המקומי בלבד. לא מיגרציה, ולא רץ על staging.
// שימוש (מתוך site/, אחרי npm run db:migrate:local):
//   node scripts/seed-local-availability.mjs
// מה נכנס (מחליף את השעות הקבועות המקומיות!):
// - שעות קבועות: א׳–ה׳ 09:00–13:00 + 16:00–19:00, ו׳ 08:00–14:00, ש׳ סגור
// - תור לדוגמה מחר ב-10:00 (30 דקות) ותור מבוטל מחר ב-16:00 (לא תופס)
// - חסימה של יום שלם בעוד 3 ימים
// הרצה חוזרת מחליפה את נתוני הדוגמה (לא מכפילה).
// כותב ישירות לקובץ ה-SQLite של D1 המקומי (.cloudflare/state). ל-cf d1 query אין מצב מקומי,
// וכך גם אין שום דרך שהסקריפט ייגע במסד אמיתי. אם יש כמה מסדים מקומיים – נבחר זה שעודכן אחרון.
// חלופה בלי סקריפט: /admin/availability בשרת המקומי (סיסמת פיתוח ב-.dev.vars.example).
import { readdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { addDays, localDateOf, toIsoUtc, zonedToUtc } from "../src/lib/time.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, ".cloudflare", "state", "v3", "d1", "miniflare-D1DatabaseObject");
let files = [];
try {
  files = readdirSync(dir)
    .filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .map((f) => join(dir, f))
    .filter((f) => {
      const db = new DatabaseSync(f, { readOnly: true });
      try {
        return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'weekly_hours'").get());
      } finally {
        db.close();
      }
    })
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
} catch {
  // אין עדיין מצב מקומי
}
if (files.length === 0) {
  console.error("לא נמצא D1 מקומי עם הטבלאות. הריצו קודם: npm run db:migrate:local (ואז npm run dev פעם אחת).");
  process.exit(1);
}

const today = localDateOf(new Date());
const at = (date, hhmm) => toIsoUtc(zonedToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))));
const tomorrow = addDays(today, 1);
const blocked = addDays(today, 3);

const db = new DatabaseSync(files[0]);
db.exec("BEGIN");
try {
  db.exec("DELETE FROM weekly_hours");
  const wk = db.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, ?, ?)");
  for (const wd of [0, 1, 2, 3, 4]) {
    wk.run(wd, 540, 780);
    wk.run(wd, 960, 1140);
  }
  wk.run(5, 480, 840);
  db.exec("DELETE FROM appointments WHERE manage_code_hash LIKE 'seed-local-%'");
  const ap = db.prepare(
    `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
     VALUES (NULL, 'רק שיער', 30, 'לקוח לדוגמה', '972500000000', ?, ?, ?, ?)`,
  );
  ap.run(at(tomorrow, "10:00"), at(tomorrow, "10:30"), "booked", "seed-local-1");
  ap.run(at(tomorrow, "16:00"), at(tomorrow, "16:30"), "cancelled_by_customer", "seed-local-2");
  db.exec("DELETE FROM availability_blocks WHERE reason = 'seed-local'");
  db.prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES (?, ?, 'seed-local')").run(
    at(blocked, "00:00"),
    at(addDays(blocked, 1), "00:00"),
  );
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}
db.close();
console.log(`נטען ל-${files[0]}:\nשעות קבועות, תור מחר (${tomorrow}) ב-10:00, תור מבוטל מחר ב-16:00, חסימה ב-${blocked}.`);
