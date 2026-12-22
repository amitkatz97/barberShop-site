/**
 * תמונת שיתוף (Open Graph) 1200×630 מתמונת הפתיח: node scripts/make-og-image.mjs
 * להריץ מחדש כשמחליפים את public/images/hero.webp בצילום אמיתי.
 */
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../public/images/", import.meta.url));
const info = await sharp(`${dir}hero.webp`)
  .resize(1200, 630, { fit: "cover", position: "centre" })
  .jpeg({ quality: 78, mozjpeg: true })
  .toFile(`${dir}og.jpg`);
console.log(`og.jpg: ${info.width}×${info.height}, ${Math.round(info.size / 1024)}KB`);
