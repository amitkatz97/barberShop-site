// מייצר את תמונת המפה הקבועה של כרטיס "ביקור" (F1): public/images/map.{avif,webp}.
// התמונות שנוצרו נשמרות ב-git; הסקריפט הוא רק כדי לייצר אותן מחדש (למשל אם הנעץ זז).
//
// שימוש: node scripts/make-static-map.mjs
// (מאחורי פרוקסי: NODE_USE_ENV_PROXY=1 node scripts/make-static-map.mjs)
//
// מקור: אריחי OpenStreetMap (© OpenStreetMap contributors, ODbL). הקרדיט מוצג ליד המפה באתר.
// מדיניות השימוש באריחים (https://operations.osmfoundation.org/policies/tiles/):
// User-Agent מזהה וכללי, כל אריח יורד פעם אחת (נשמר במטמון מקומי), בהורדה סדרתית ואיטית, בלי הורדה המונית.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { business } from "../src/config/business.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public", "images");
const cacheDir = join(tmpdir(), "osm-tile-cache");

const ZOOM = 17;
const TILE = 256;
// 8:5 (design.md 6), ברזולוציה כפולה לרוחב הכרטיס (~34rem) במסכי רטינה
const WIDTH = 1200;
const HEIGHT = 750;
const EMBER = "#e8893a";
const NIGHT = "#0f0d0b";
const USER_AGENT = "small-business-static-map-generator/1.0 (one-off static map, cached tiles)";

const { lat, lng } = business.geo;

/** מיקום הנקודה בפיקסלים בעולם של רמת הזום (Web Mercator). */
function worldPixel(latDeg, lngDeg, z) {
  const n = 2 ** z * TILE;
  const rad = (latDeg * Math.PI) / 180;
  return {
    x: ((lngDeg + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  };
}

async function tile(z, x, y) {
  const file = join(cacheDir, `${z}-${x}-${y}.png`);
  if (existsSync(file)) return readFileSync(file);
  const res = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(file, buf);
  await new Promise((r) => setTimeout(r, 250)); // הורדה איטית ומנומסת
  return buf;
}

mkdirSync(cacheDir, { recursive: true });
const p = worldPixel(lat, lng, ZOOM);
const left = Math.round(p.x - WIDTH / 2);
const top = Math.round(p.y - HEIGHT / 2);
const tx0 = Math.floor(left / TILE);
const ty0 = Math.floor(top / TILE);
const tx1 = Math.floor((left + WIDTH - 1) / TILE);
const ty1 = Math.floor((top + HEIGHT - 1) / TILE);

const composites = [];
for (let ty = ty0; ty <= ty1; ty++) {
  for (let tx = tx0; tx <= tx1; tx++) {
    composites.push({ input: await tile(ZOOM, tx, ty), left: (tx - tx0) * TILE, top: (ty - ty0) * TILE });
  }
}
console.log(`tiles: ${composites.length} (zoom ${ZOOM})`);

const gridW = (tx1 - tx0 + 1) * TILE;
const gridH = (ty1 - ty0 + 1) * TILE;
const grid = await sharp({ create: { width: gridW, height: gridH, channels: 3, background: "#fff" } })
  .composite(composites)
  .png()
  .toBuffer();

// חיתוך סביב הנקודה, וגוון כהה-חם שמתאים לעיצוב (רחובות נשארים קריאים)
const cropped = await sharp(grid)
  .extract({ left: left - tx0 * TILE, top: top - ty0 * TILE, width: WIDTH, height: HEIGHT })
  .modulate({ saturation: 0, brightness: 0.5 })
  .tint("#b3a393")
  .png()
  .toBuffer();

// נעץ בצבע המותג; הקצה התחתון בדיוק על הנקודה
const PIN_W = 56;
const PIN_H = 76;
const pin = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 56 76">
  <ellipse cx="28" cy="73" rx="10" ry="3" fill="#000" opacity=".45"/>
  <path d="M28 73 C28 73 4 44 4 28 A24 24 0 1 1 52 28 C52 44 28 73 28 73 Z" fill="${EMBER}" stroke="${NIGHT}" stroke-width="3"/>
  <circle cx="28" cy="28" r="9" fill="${NIGHT}"/>
</svg>`);
const px = Math.round(p.x - left);
const py = Math.round(p.y - top);
const final = sharp(cropped).composite([{ input: pin, left: px - PIN_W / 2, top: py - 73 }]);

const webp = await final.clone().webp({ quality: 62, effort: 6 }).toBuffer();
const avif = await final.clone().avif({ quality: 50, effort: 6 }).toBuffer();
writeFileSync(join(outDir, "map.webp"), webp);
writeFileSync(join(outDir, "map.avif"), avif);
console.log(`map.webp ${(webp.length / 1024).toFixed(1)}KB, map.avif ${(avif.length / 1024).toFixed(1)}KB, ${WIDTH}x${HEIGHT}, pin at ${px},${py}`);
