// מייצר ערך לסוד ADMIN_PASSWORD_HASH (F8 – התחברות אדמין). הסיסמה עצמה לא נשמרת בשום מקום.
//
// שימוש:
//   node scripts/admin-password-hash.mjs              # מבקש סיסמה (בלי להציג אותה) ומדפיס גיבוב
//   echo -n "<סיסמה>" | node scripts/admin-password-hash.mjs
//   node scripts/admin-password-hash.mjs --generate   # מייצר סיסמה אקראית חזקה, ומדפיס סיסמה + גיבוב
//
// את הגיבוב מגדירים כסוד בפלטפורמה (לא בקוד ולא במסמכים). את הסיסמה מוסרים לספר בערוץ מאובטח.
// אותו פורמט כמו src/lib/admin/crypto.ts: pbkdf2-sha256$<iterations>$<salt>$<hash>
import { webcrypto as crypto } from "node:crypto";
import { createInterface } from "node:readline";

const ITERATIONS = 30_000; // Workers מגביל ל-100,000; נמוך יותר כדי להישאר בזמן ה-CPU של המסלול החינמי
const MIN_LENGTH = 12;

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return `pbkdf2-sha256$${ITERATIONS}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}

function generatePassword() {
  // 20 תווים מתוך אלפבית בלי תווים מבלבלים (0/O, 1/l/I) ≈ 110 ביט
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const out = [];
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  for (const b of bytes) {
    if (b < 256 - (256 % alphabet.length)) out.push(alphabet[b % alphabet.length]);
    if (out.length === 20) break;
  }
  return out.join("").replace(/(.{5})(?!$)/g, "$1-");
}

async function readHidden(prompt) {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString("utf-8").replace(/\r?\n$/, "");
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => {
    if (s.includes(prompt)) process.stdout.write(s);
  };
  return new Promise((resolve) =>
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    }),
  );
}

if (process.argv.includes("--generate")) {
  const password = generatePassword();
  console.log(`password: ${password}`);
  console.log(`ADMIN_PASSWORD_HASH: ${await hash(password)}`);
} else {
  const password = await readHidden("סיסמה: ");
  if (password.length < MIN_LENGTH) {
    console.error(`הסיסמה קצרה מדי (לפחות ${MIN_LENGTH} תווים). אפשר להשתמש ב---generate.`);
    process.exit(1);
  }
  console.log(await hash(password));
}
