// מייצר זוג מפתחות VAPID ל-Web Push (F6 – התראות לספר). בחינם, בלי ספק חיצוני.
//
// שימוש:
//   node scripts/vapid-keys.mjs <נתיב-לקובץ-המפתח-הפרטי>
//   למשל: node scripts/vapid-keys.mjs ~/secure/vapid-staging.key
//
// - המפתח הציבורי מודפס למסך (הוא לא סוד: הוא נשלח לדפדפן בכל מקרה).
// - המפתח הפרטי נכתב רק לקובץ שבחרת (הרשאות 600), ולא מודפס. אסור לשמור אותו בתוך הריפו –
//   הסקריפט מסרב לנתיב בתוך תיקיית git. אחרי שמגדירים אותו כסוד בפלטפורמה, מוחקים את הקובץ.
// - הקובץ לא נדרס אם כבר קיים (כדי לא לאבד מפתח פעיל בטעות).
//
// החלפת מפתחות מנתקת את כל המכשירים הרשומים: הספר צריך להפעיל התראות מחדש במסך "התראות".
// פורמט: base64url. ציבורי = נקודה לא דחוסה P-256 (65 בתים), פרטי = d (32 בתים). כמו src/lib/push/webpush.ts.
import { webcrypto as crypto } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";

const arg = process.argv[2];
if (!arg || arg.startsWith("-")) {
  console.error("שימוש: node scripts/vapid-keys.mjs <נתיב-לקובץ-המפתח-הפרטי>  (מחוץ לריפו)");
  process.exit(2);
}
const target = resolve(arg.replace(/^~(?=$|\/)/, homedir()));

// לא בתוך ריפו git (גם לא בריפו אחר) – כדי שהמפתח לא ייכנס ל-commit בטעות
for (let dir = dirname(target); ; dir = dirname(dir)) {
  if (existsSync(resolve(dir, ".git"))) {
    console.error(`הנתיב נמצא בתוך ריפו git (${dir}). בחר נתיב מחוץ לריפו.`);
    process.exit(1);
  }
  if (dirname(dir) === dir) break;
}
if (existsSync(target)) {
  console.error("הקובץ כבר קיים. בחר נתיב אחר (לא דורסים מפתח קיים).");
  process.exit(1);
}
if (!existsSync(dirname(target))) {
  console.error(`התיקייה ${dirname(target)} לא קיימת.`);
  process.exit(1);
}

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const privateKey = jwk.d;
if (Buffer.from(publicKey, "base64url").length !== 65 || Buffer.from(privateKey, "base64url").length !== 32) {
  console.error("יצירת המפתח נכשלה (אורך לא צפוי).");
  process.exit(1);
}

writeFileSync(target, privateKey + "\n", { mode: 0o600, flag: "wx" });
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`המפתח הפרטי (VAPID_PRIVATE_KEY) נכתב ל: ${target}`);
console.log("להגדיר את שניהם כסודות ב-Worker, ואז למחוק את הקובץ. לא לשמור בריפו ולא לשלוח בצ'אט.");
