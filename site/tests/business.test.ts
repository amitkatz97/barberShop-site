import { describe, expect, it } from "vitest";
import { contactLinks, toInternational } from "../src/config/business";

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
});
