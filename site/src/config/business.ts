/**
 * פרטי העסק – המקום היחיד שבו מוגדרים שם, כתובת, טלפון וקישורים.
 * כל הכפתורים והקישורים באתר (חיוג, וואטסאפ, תחתית, Schema) נבנים מכאן.
 */

export interface BusinessConfig {
  name: string;
  shortName: string;
  tagline: string;
  address: {
    street: string;
    city: string;
    country: string;
  };
  /**
   * טלפון בפורמט מקומי, למשל "050-1234567".
   * null = עוד אין מספר: מוצג "הטלפון יתעדכן בקרוב" והכפתורים לא לחיצים.
   */
  phone: string | null;
  /**
   * נתיב ללוגו בתוך public, למשל "/images/logo.svg".
   * null = עוד אין לוגו: בכותרת מוצג שם העסק כטקסט.
   */
  logo: string | null;
  /** כתובת התפעול של הסוכנות לא נשמרת כאן; היא משתנה סביבה (ראו docs/deployment.md). */
}

export const business: BusinessConfig = {
  name: "קובי טולדנו עיצוב שיער",
  shortName: "קובי טולדנו",
  tagline: "תספורת טובה, בלי להתקשר. קובעים תור בדקה.",
  address: {
    street: "הרב קוק 6",
    city: "טבריה",
    country: "IL",
  },
  phone: null,
  logo: null,
};

/** הכתובת המלאה לתצוגה. */
export const fullAddress = `${business.address.street}, ${business.address.city}`;

/** קישור לחיפוש הכתובת בגוגל מפות (קישור בלבד, בלי הטמעה ובלי עוגיות צד שלישי). */
export const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  `${business.address.street} ${business.address.city}`,
)}`;

/** ממיר טלפון ישראלי לפורמט בינלאומי בלי סימנים: "050-1234567" => "972501234567". */
export function toInternational(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("972")) return digits;
  if (digits.startsWith("0")) return `972${digits.slice(1)}`;
  return digits;
}

export interface ContactLinks {
  hasPhone: boolean;
  display: string;
  tel: string | null;
  whatsapp: string | null;
}

/** כל קישורי הטלפון נגזרים מכאן. */
export function contactLinks(phone: string | null = business.phone): ContactLinks {
  if (!phone) {
    return { hasPhone: false, display: "הטלפון יתעדכן בקרוב", tel: null, whatsapp: null };
  }
  const intl = toInternational(phone);
  return {
    hasPhone: true,
    display: phone,
    tel: `tel:+${intl}`,
    whatsapp: `https://wa.me/${intl}`,
  };
}

/** טקסטים של הפתיח בדף הבית. החלק השני של הכותרת מודגש בצבע המותג. */
export const heroText = {
  titleStart: "תספורת טובה,",
  titleAccent: "בלי להתקשר.",
  lead: "קובעים תור אצל קובי בדקה, מהטלפון. בוחרים תספורת, יום ושעה – וזהו.",
};

/** כותרת כרטיס "ביקור" (איך מגיעים) בדף הבית. */
export const visitTitle = "נתראה בהרב קוק.";

/**
 * טקסט "על המספרה" – זמני, עד שהבעלים ישלח טקסט משלו.
 */
export const aboutTitle = "בכיסא של קובי לא ממהרים.";
export const aboutText: string[] = [
  "כל תספורת מתחילה בשיחה קצרה על מה שמתאים לך, ונגמרת כשאתה יוצא מרוצה.",
  "תספורות לגברים ולילדים, עיצוב זקן, והכל בתור מסודר – בלי לחכות ובלי להתקשר.",
];

/** שעות פתיחה: יוצגו לפי הזמינות שהספר מגדיר (F7). עד אז – הודעה זמנית. */
export const hoursPlaceholder = "שעות הפתיחה יתעדכנו בקרוב";
