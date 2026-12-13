import { describe, expect, it } from "vitest";
import { contactLinks, toInternational } from "../src/config/business";
import { activeServices, services } from "../src/data/services";

describe("פרטי העסק", () => {
  it("בלי טלפון: טקסט זמני ובלי קישורים", () => {
    expect(contactLinks(null)).toEqual({ hasPhone: false, display: "הטלפון יתעדכן בקרוב", tel: null, whatsapp: null });
  });

  it("עם טלפון: חיוג ווואטסאפ נגזרים מאותו מספר", () => {
    const c = contactLinks("050-1234567");
    expect(c.tel).toBe("tel:+972501234567");
    expect(c.whatsapp).toBe("https://wa.me/972501234567");
    expect(toInternational("+972 50 123 4567")).toBe("972501234567");
  });

  it("ארבעה סוגי תספורת עם המשכים שהוחלטו, בלי מחירים", () => {
    expect(activeServices().map((s) => [s.name, s.durationMin])).toEqual([
      ["תספורת מלאה", 45],
      ["רק שיער", 30],
      ["רק זקן", 15],
      ["תספורת ילד", 30],
    ]);
    expect(services.every((s) => s.price === null)).toBe(true);
  });
});
