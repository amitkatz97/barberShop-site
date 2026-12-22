import { describe, expect, it } from "vitest";
import { business, contactLinks, navigationLinks, toInternational } from "../src/config/business";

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

  it("מיקום המספרה לפי הנ.צ מהבעלים", () => {
    expect(business.geo).toEqual({ lat: 32.77742, lng: 35.510745 });
  });

  it("קישורי ניווט: Google Maps ו-Waze אל הנקודה המדויקת", () => {
    expect(navigationLinks()).toEqual({
      googleMaps: "https://www.google.com/maps/dir/?api=1&destination=32.777420%2C35.510745",
      waze: "https://waze.com/ul?ll=32.777420,35.510745&navigate=yes",
    });
  });

  it("קישורי ניווט נבנים מכל נקודה (6 ספרות אחרי הנקודה)", () => {
    const n = navigationLinks({ lat: 31.7683, lng: 35.21371234 });
    expect(n.googleMaps).toBe("https://www.google.com/maps/dir/?api=1&destination=31.768300%2C35.213712");
    expect(n.waze).toBe("https://waze.com/ul?ll=31.768300,35.213712&navigate=yes");
  });
});
