import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import {
  activeOnly,
  createService,
  DUPLICATE_NAME_ERROR,
  getService,
  listActiveServices,
  listServices,
  nextSortOrder,
  serviceToFormValues,
  summaryLine,
  updateService,
  validateService,
  type ServiceFormValues,
} from "../src/lib/services";

const form = (over: Partial<ServiceFormValues> = {}): ServiceFormValues => ({
  name: "תספורת מלאה",
  description: "שיער + זקן",
  durationMin: "45",
  price: "",
  sortOrder: "1",
  hidden: false,
  ...over,
});

describe("ולידציה של סוג תספורת", () => {
  it("שם ומשך חובה", () => {
    const r = validateService(form({ name: "  ", durationMin: "" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["durationMin", "name"]);
    expect(r.values.name).toBe("  "); // הערכים חוזרים לטופס כמו שהוקלדו
  });

  it("מחיר אופציונלי: ריק = null (אין מחיר)", () => {
    const r = validateService(form({ price: "  " }));
    expect(r.ok && r.value.price).toBe(null);
  });

  it("מחיר מתקבל גם עם ₪, רווחים או פסיק", () => {
    for (const [raw, n] of [["80", 80], ["₪80", 80], ["80 ₪", 80], ["1,200", 1200], ['90 ש"ח', 90], ["٨٠", 80]] as const) {
      const r = validateService(form({ price: raw }));
      expect(r.ok && r.value.price, raw).toBe(n);
    }
  });

  it("מחיר לא תקין נדחה עם הודעה ברורה (גם 0 – כדי לא להציג \"0 ₪\")", () => {
    for (const raw of ["0", "-5", "80.5", "abc", "100000"]) {
      const r = validateService(form({ price: raw }));
      expect(r.ok, raw).toBe(false);
      if (!r.ok) expect(r.errors.price, raw).toBeTruthy();
    }
  });

  it("משך: מספר שלם 5–240, בקפיצות של 5", () => {
    for (const ok of ["5", "15", "45", "240", " 30 "]) expect(validateService(form({ durationMin: ok })).ok, ok).toBe(true);
    for (const bad of ["0", "3", "42", "245", "30.5", "חצי שעה", "-15"]) {
      const r = validateService(form({ durationMin: bad }));
      expect(r.ok, bad).toBe(false);
    }
  });

  it("סדר תצוגה: 1–999", () => {
    expect(validateService(form({ sortOrder: "0" })).ok).toBe(false);
    expect(validateService(form({ sortOrder: "" })).ok).toBe(false);
    expect(validateService(form({ sortOrder: "1000" })).ok).toBe(false);
    expect(validateService(form({ sortOrder: "12" })).ok).toBe(true);
  });

  it("שם ותיאור: רווחים מיותרים מנוקים; אורך מוגבל; תיאור ריק = null", () => {
    const r = validateService(form({ name: "  רק   זקן ", description: "   " }));
    expect(r.ok && [r.value.name, r.value.description]).toEqual(["רק זקן", null]);
    expect(validateService(form({ name: "א".repeat(41) })).ok).toBe(false);
    expect(validateService(form({ description: "א".repeat(81) })).ok).toBe(false);
  });

  it("checkbox 'הסתר מהאתר' = active false", () => {
    const r = validateService(form({ hidden: true }));
    expect(r.ok && r.value.active).toBe(false);
  });
});

describe("תצוגה", () => {
  it("שורת סיכום: בלי מחיר / עם מחיר", () => {
    expect(summaryLine({ durationMin: 45, price: null })).toBe("45 דקות · בלי מחיר");
    expect(summaryLine({ durationMin: 30, price: 70 })).toBe("30 דקות · ₪70");
  });

  it("רק פעילים, לפי סדר ואז מזהה", () => {
    const list = [
      { id: 3, sortOrder: 2, active: true },
      { id: 1, sortOrder: 2, active: true },
      { id: 2, sortOrder: 1, active: false },
      { id: 4, sortOrder: 0, active: true },
    ];
    expect(activeOnly(list).map((s) => s.id)).toEqual([4, 1, 3]);
  });
});

describe("סוגי תספורת במסד", () => {
  it("ארבעת הסוגים ההתחלתיים מהמיגרציה, בלי מחירים", async () => {
    const { d1 } = createTestD1();
    const list = await listActiveServices(d1);
    expect(list.map((s) => [s.name, s.durationMin, s.price])).toEqual([
      ["תספורת מלאה", 45, null],
      ["רק שיער", 30, null],
      ["רק זקן", 15, null],
      ["תספורת ילד", 30, null],
    ]);
  });

  it("הוספה: מופיע מיד ברשימה שהאתר קורא", async () => {
    const { d1 } = createTestD1();
    const v = validateService(form({ name: "פן", description: "", durationMin: "20", price: "50", sortOrder: String(await nextSortOrder(d1)) }));
    if (!v.ok) throw new Error("invalid");
    const r = await createService(d1, v.value);
    expect(r.ok).toBe(true);
    const site = await listActiveServices(d1);
    expect(site.at(-1)).toMatchObject({ name: "פן", durationMin: 20, price: 50, sortOrder: 5, description: null });
  });

  it("עריכת מחיר ואז מחיקתו: אחרי מחיקה המחיר null", async () => {
    const { d1 } = createTestD1();
    const s = (await getService(d1, 1))!;
    const withPrice = validateService({ ...serviceToFormValues(s), price: "90" });
    if (!withPrice.ok) throw new Error("invalid");
    await updateService(d1, 1, withPrice.value);
    expect((await getService(d1, 1))!.price).toBe(90);

    const cleared = validateService({ ...serviceToFormValues((await getService(d1, 1))!), price: "" });
    if (!cleared.ok) throw new Error("invalid");
    await updateService(d1, 1, cleared.value);
    expect((await listActiveServices(d1)).find((x) => x.id === 1)!.price).toBeNull();
  });

  it("הסתרה: נעלם מהאתר, נשאר באדמין, ואפשר להחזיר", async () => {
    const { d1 } = createTestD1();
    const s = (await getService(d1, 3))!;
    const hide = validateService({ ...serviceToFormValues(s), hidden: true });
    if (!hide.ok) throw new Error("invalid");
    await updateService(d1, 3, hide.value);
    expect((await listActiveServices(d1)).map((x) => x.id)).not.toContain(3);
    expect((await listServices(d1)).find((x) => x.id === 3)!.active).toBe(false);

    const show = validateService({ ...serviceToFormValues((await getService(d1, 3))!), hidden: false });
    if (!show.ok) throw new Error("invalid");
    await updateService(d1, 3, show.value);
    expect((await listActiveServices(d1)).map((x) => x.id)).toContain(3);
  });

  it("סדר תצוגה משנה את הסדר באתר", async () => {
    const { d1 } = createTestD1();
    const s = (await getService(d1, 4))!;
    const v = validateService({ ...serviceToFormValues(s), sortOrder: "1" });
    if (!v.ok) throw new Error("invalid");
    await updateService(d1, 4, v.value);
    // שוויון בסדר (1) → לפי מזהה: 1 ואז 4
    expect((await listActiveServices(d1)).map((x) => x.id)).toEqual([1, 4, 2, 3]);
  });

  it("שם כפול נדחה (גם מול סוג מוסתר), ברמת המסד", async () => {
    const { d1 } = createTestD1();
    const v = validateService(form({ name: "רק זקן" }));
    if (!v.ok) throw new Error("invalid");
    expect(await createService(d1, v.value)).toEqual({ ok: false, reason: "duplicate_name" });
    expect(await updateService(d1, 1, v.value)).toEqual({ ok: false, reason: "duplicate_name" });
    expect(DUPLICATE_NAME_ERROR).toContain("כבר יש");
    expect((await listServices(d1)).length).toBe(4);
  });

  it("עדכון סוג שלא קיים", async () => {
    const { d1 } = createTestD1();
    const v = validateService(form({ name: "חדש" }));
    if (!v.ok) throw new Error("invalid");
    expect(await updateService(d1, 999, v.value)).toEqual({ ok: false, reason: "not_found" });
  });

  it("שינוי משך לא משנה תורים שכבר נקבעו", async () => {
    const { d1, raw } = createTestD1();
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, manage_code_hash)
         VALUES (1, 'תספורת מלאה', 45, 'דנה', '972501234567', '2026-12-24T08:00:00Z', '2026-12-24T08:45:00Z', 'h1')`,
      )
      .run();
    const s = (await getService(d1, 1))!;
    const v = validateService({ ...serviceToFormValues(s), name: "מלאה פלוס", durationMin: "60" });
    if (!v.ok) throw new Error("invalid");
    await updateService(d1, 1, v.value);

    expect((await getService(d1, 1))!.durationMin).toBe(60);
    expect(raw.prepare("SELECT service_name, duration_min, starts_at, ends_at FROM appointments").get()).toEqual({
      service_name: "תספורת מלאה",
      duration_min: 45,
      starts_at: "2026-12-24T08:00:00Z",
      ends_at: "2026-12-24T08:45:00Z",
    });
  });
});
