/**
 * כל התמונות באתר, במקום אחד. הקבצים עצמם בתיקייה site/public/images/.
 *
 * החלפת תמונה זמנית בתמונה אמיתית: מחליפים את הקובץ באותו שם.
 * אם הקובץ החדש בפורמט אחר (למשל hero.jpg במקום hero.svg), מעדכנים רק את הסיומת בשורה המתאימה כאן.
 */
export interface SiteImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export const images = {
  hero: { src: "/images/hero.svg", alt: "", width: 1200, height: 900 },
  about: { src: "/images/about.svg", alt: "המספרה מבפנים (תמונה זמנית)", width: 800, height: 1000 },
  gallery: [
    { src: "/images/gallery-1.svg", alt: "עבודה מהמספרה (תמונה זמנית 1)", width: 800, height: 800 },
    { src: "/images/gallery-2.svg", alt: "עבודה מהמספרה (תמונה זמנית 2)", width: 800, height: 800 },
    { src: "/images/gallery-3.svg", alt: "עבודה מהמספרה (תמונה זמנית 3)", width: 800, height: 800 },
    { src: "/images/gallery-4.svg", alt: "עבודה מהמספרה (תמונה זמנית 4)", width: 800, height: 800 },
    { src: "/images/gallery-5.svg", alt: "עבודה מהמספרה (תמונה זמנית 5)", width: 800, height: 800 },
    { src: "/images/gallery-6.svg", alt: "עבודה מהמספרה (תמונה זמנית 6)", width: 800, height: 800 },
  ],
  map: { src: "/images/map.svg", alt: "", width: 800, height: 500 },
} satisfies Record<string, SiteImage | SiteImage[]>;
