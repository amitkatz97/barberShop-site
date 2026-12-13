// מייצר תמונות זמניות (SVG מופשט עם אייקון מספריים) אל public/images.
// הרצה: npm run placeholders. הקבצים נכתבים מחדש, אז אל תריצו אחרי שהוחלפו בתמונות אמיתיות.
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "images");
mkdirSync(outDir, { recursive: true });

const ACCENT = "#d4a24c";

const scissors = (x, y, s, color = ACCENT, opacity = 0.9) => `
  <g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round" opacity="${opacity}">
    <circle cx="-26" cy="46" r="16"/>
    <circle cx="26" cy="46" r="16"/>
    <path d="M-16 33 L38 -64"/>
    <path d="M16 33 L-38 -64"/>
    <circle cx="0" cy="4" r="3.5" fill="${color}"/>
  </g>`;

const comb = (x, y, s, color = ACCENT, opacity = 0.5) => {
  let teeth = "";
  for (let i = 0; i < 12; i++) teeth += `<path d="M${-55 + i * 10} 0 V26"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s}) rotate(-18)" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" opacity="${opacity}">
    <rect x="-62" y="-14" width="124" height="14" rx="5"/>${teeth}</g>`;
};

const stripes = (w, h, color, opacity) => {
  let out = "";
  for (let i = -h; i < w + h; i += 70) {
    out += `<path d="M${i} ${h} L${i + h} 0" stroke="${color}" stroke-width="18" opacity="${opacity}"/>`;
  }
  return out;
};

function svg({ w, h, from, to, angle = 135, body = "", label = "" }) {
  const rad = (angle * Math.PI) / 180;
  const x2 = (50 + Math.cos(rad) * 50).toFixed(1);
  const y2 = (50 + Math.sin(rad) * 50).toFixed(1);
  const x1 = (100 - Number(x2)).toFixed(1);
  const y1 = (100 - Number(y2)).toFixed(1);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${label}">
  <defs>
    <linearGradient id="g" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">
      <stop offset="0" stop-color="${from}"/>
      <stop offset="1" stop-color="${to}"/>
    </linearGradient>
    <radialGradient id="glow" cx="70%" cy="30%" r="60%">
      <stop offset="0" stop-color="${ACCENT}" stop-opacity="0.22"/>
      <stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#g)"/>
  <rect width="${w}" height="${h}" fill="url(#glow)"/>
  ${body}
</svg>
`;
}

const files = {
  "hero.svg": svg({
    w: 1200, h: 900, from: "#16181b", to: "#2a2620", angle: 120, label: "תמונה זמנית",
    body: `${stripes(1200, 900, "#ffffff", 0.025)}
      <circle cx="840" cy="420" r="260" fill="none" stroke="${ACCENT}" stroke-width="2" opacity="0.25"/>
      <circle cx="840" cy="420" r="190" fill="none" stroke="${ACCENT}" stroke-width="1" opacity="0.18"/>
      ${scissors(840, 420, 2.2)}${comb(330, 700, 1.6, ACCENT, 0.25)}`,
  }),
  "about.svg": svg({
    w: 800, h: 1000, from: "#1d1a16", to: "#121315", angle: 70, label: "תמונה זמנית",
    body: `<rect x="120" y="140" width="560" height="720" rx="280" fill="none" stroke="${ACCENT}" stroke-width="2" opacity="0.3"/>
      ${scissors(400, 480, 2)}${comb(400, 760, 1.4, ACCENT, 0.35)}`,
  }),
  "map.svg": svg({
    w: 800, h: 500, from: "#17191c", to: "#1f2226", angle: 0, label: "מקום שמור למפה",
    body: `<g stroke="#ffffff" opacity="0.08" stroke-width="10" fill="none">
        <path d="M0 140 C200 120 300 260 800 220"/><path d="M0 380 C260 330 520 420 800 360"/>
        <path d="M260 0 C280 160 220 320 300 500"/><path d="M560 0 C520 200 600 300 540 500"/></g>
      <g transform="translate(400 230)"><path d="M0 50 C-40 0 -44 -20 -44 -34 A44 44 0 0 1 44 -34 C44 -20 40 0 0 50 Z" fill="${ACCENT}"/>
      <circle cx="0" cy="-34" r="15" fill="#17191c"/></g>`,
  }),
};

const galleryVariants = [
  { from: "#1b1d20", to: "#2c261c", angle: 45 },
  { from: "#221e18", to: "#141517", angle: 160 },
  { from: "#151719", to: "#26221d", angle: 220 },
  { from: "#1f1c18", to: "#18191b", angle: 300 },
  { from: "#141618", to: "#2a241a", angle: 90 },
  { from: "#24201a", to: "#151618", angle: 10 },
];

galleryVariants.forEach((v, i) => {
  const n = i + 1;
  const extra =
    n % 3 === 0
      ? stripes(800, 800, ACCENT, 0.06)
      : n % 2 === 0
        ? `<circle cx="400" cy="400" r="250" fill="none" stroke="${ACCENT}" stroke-width="2" opacity="0.25"/>`
        : `<rect x="170" y="170" width="460" height="460" rx="40" fill="none" stroke="${ACCENT}" stroke-width="2" opacity="0.22" transform="rotate(12 400 400)"/>`;
  files[`gallery-${n}.svg`] = svg({
    w: 800, h: 800, ...v, label: "תמונה זמנית",
    body: `${extra}${n % 2 === 0 ? comb(400, 400, 2.2, ACCENT, 0.8) : scissors(400, 400, 1.9)}`,
  });
});

files["favicon.svg"] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#141517"/>
  ${scissors(32, 30, 0.34, ACCENT, 1)}
</svg>
`;

for (const [name, content] of Object.entries(files)) {
  const target = name === "favicon.svg" ? join(outDir, "..", name) : join(outDir, name);
  writeFileSync(target, content);
  console.log("wrote", target);
}
