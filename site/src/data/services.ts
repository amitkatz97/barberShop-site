/**
 * נתונים זמניים של סוגי התספורת לדף הבית (שער 2).
 * בפיתוח F8 הם יגיעו מטבלת services ב-D1 (ראו migrations/0002_seed_services.sql – אותם ערכים).
 *
 * מחיר: אופציונלי. null = לא מוצג שום אזכור של מחיר (החלטת הבעלים 13.12.2026).
 */
export interface Service {
  id: number;
  name: string;
  description: string;
  durationMin: number;
  /** מחיר בשקלים, או null כשאין מחיר. */
  price: number | null;
  sortOrder: number;
  active: boolean;
}

export const services: Service[] = [
  {
    id: 1,
    name: "תספורת מלאה",
    description: "שיער + זקן",
    durationMin: 45,
    price: null,
    sortOrder: 1,
    active: true,
  },
  {
    id: 2,
    name: "רק שיער",
    description: "תספורת בלי זקן",
    durationMin: 30,
    price: null,
    sortOrder: 2,
    active: true,
  },
  {
    id: 3,
    name: "רק זקן",
    description: "עיצוב וסידור זקן",
    durationMin: 15,
    price: null,
    sortOrder: 3,
    active: true,
  },
  {
    id: 4,
    name: "תספורת ילד",
    description: "לילדים",
    durationMin: 30,
    price: null,
    sortOrder: 4,
    active: true,
  },
];

export function activeServices(list: Service[] = services): Service[] {
  return list.filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder);
}
