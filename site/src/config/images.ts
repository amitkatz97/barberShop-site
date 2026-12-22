/**
 * כל התמונות באתר, במקום אחד. הקבצים עצמם בתיקייה site/public/images/.
 * שמות החריצים ומידותיהם לפי docs/design.md, סעיף 6.
 *
 * החלפת תמונה זמנית בתמונה אמיתית: מחליפים את הקובץ באותו שם (גם את ה-.avif וגם את ה-.webp).
 * אם הקובץ החדש בפורמט אחר (למשל hero.jpg), משנים רק את השורה המתאימה כאן:
 * src לקובץ החדש, ומוחקים את avif אם אין גרסת AVIF.
 *
 * hero, heroMobile, visit, visitMobile: כרגע צילומי סטוק זמניים מ-Unsplash
 * (רישיון ומקור: docs/design-directions.md, "תמונות"). מוחלפים בצילומים אמיתיים לפני העלייה לאוויר.
 * hero (דסקטופ) נשמר כבר הפוך אופקית, כדי שהצד הימני – שם הטקסט – יהיה רגוע. צילום אמיתי לא צריך היפוך.
 */
export interface SiteImage {
  /** הקובץ הראשי (WebP, או JPG/PNG/SVG). זה מה שנטען כשאין תמיכה ב-AVIF. */
  src: string;
  /** גרסת AVIF של אותה תמונה, אם יש. */
  avif?: string;
  /** "" לתמונות אווירה; טקסט תיאורי לתמונות עם תוכן (גלריה). */
  alt: string;
  width: number;
  height: number;
}

/** "מובייל" בתמונות הפרקים ובטעינה המוקדמת של תמונת הפתיח – אותו גבול בשני המקומות */
export const MOBILE_MEDIA = "(max-width: 47.99rem)";
export const DESKTOP_MEDIA = "(min-width: 48rem)";

export const images = {
  /** פרק 1 (פתיח), דסקטופ: 3:2. צד ימין ותחתון רגועים וכהים. */
  hero: { src: "/images/hero.webp", avif: "/images/hero.avif", alt: "", width: 1600, height: 1067 },
  /** פרק 1 (פתיח), מובייל: 9:16. */
  heroMobile: { src: "/images/hero-mobile.webp", avif: "/images/hero-mobile.avif", alt: "", width: 720, height: 1280 },
  /** פרק 2 (ביקור), דסקטופ: 3:2. */
  visit: { src: "/images/visit.webp", avif: "/images/visit.avif", alt: "", width: 1600, height: 1067 },
  /** פרק 2 (ביקור), מובייל: 9:16. */
  visitMobile: { src: "/images/visit-mobile.webp", avif: "/images/visit-mobile.avif", alt: "", width: 720, height: 1280 },
  /** גלריה: 6 תמונות ריבועיות 800×800. */
  gallery: [
    { src: "/images/gallery-1.svg", alt: "עבודה מהמספרה (תמונה זמנית 1)", width: 800, height: 800 },
    { src: "/images/gallery-2.svg", alt: "עבודה מהמספרה (תמונה זמנית 2)", width: 800, height: 800 },
    { src: "/images/gallery-3.svg", alt: "עבודה מהמספרה (תמונה זמנית 3)", width: 800, height: 800 },
    { src: "/images/gallery-4.svg", alt: "עבודה מהמספרה (תמונה זמנית 4)", width: 800, height: 800 },
    { src: "/images/gallery-5.svg", alt: "עבודה מהמספרה (תמונה זמנית 5)", width: 800, height: 800 },
    { src: "/images/gallery-6.svg", alt: "עבודה מהמספרה (תמונה זמנית 6)", width: 800, height: 800 },
  ],
  /**
   * מפה קבועה בכרטיס הביקור: 8:5, ברזולוציה כפולה לרוחב הכרטיס. תמונה אמיתית מאריחי OpenStreetMap
   * (קרדיט מוצג ליד המפה), עם נעץ בנקודה של business.geo. מייצרים מחדש: node scripts/make-static-map.mjs
   */
  /**
   * תמונת שיתוף (Open Graph / וואטסאפ / פייסבוק): 1200×630 JPG, חיתוך של תמונת הפתיח.
   * מייצרים מחדש אחרי החלפת hero: node scripts/make-og-image.mjs
   */
  og: { src: "/images/og.jpg", alt: "המספרה של קובי טולדנו, טבריה", width: 1200, height: 630 },
  map: {
    src: "/images/map.webp",
    avif: "/images/map.avif",
    alt: "מפה: המספרה ברחוב הרב קוק 6, טבריה",
    width: 1200,
    height: 750,
  },
} satisfies Record<string, SiteImage | SiteImage[]>;
