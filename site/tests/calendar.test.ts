/**
 * F5: יומן גוגל וקובץ .ics. בנוסף לבדיקות היחידה יש כאן מפענח RFC 5545 קטן ומחמיר (אין מפענח זמין
 * בלי רשת): CRLF בלבד, כל שורה פיזית עד 75 אוקטטים, פרישת קיפולים, פענוח escape – והשוואה למקור.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";
import { buildIcs, escapeIcsText, eventTitle, foldIcsLine, googleCalendarUrl, icsFilename, utcStamp } from "../src/lib/calendar";
import { generateManageCode, hashManageCode, MANAGE_CODE_RATE_LIMIT } from "../src/lib/manage-code";

const enc = new TextEncoder();

/** מפענח מחמיר: מחזיר [{name, params, value}] אחרי פרישת קיפולים ופענוח TEXT. זורק על הפרה. */
function parseIcs(ics: string): { name: string; value: string }[] {
  if (!ics.endsWith("\r\n")) throw new Error("must end with CRLF");
  if (/[^\r]\n/.test(ics) || /\r[^\n]/.test(ics)) throw new Error("bare LF/CR");
  const physical = ics.slice(0, -2).split("\r\n");
  for (const l of physical) if (enc.encode(l).length > 75) throw new Error(`line > 75 octets: ${l}`);
  const logical: string[] = [];
  for (const l of physical) {
    if (l.startsWith(" ") || l.startsWith("\t")) {
      if (!logical.length) throw new Error("continuation first");
      logical[logical.length - 1] += l.slice(1);
    } else logical.push(l);
  }
  return logical.map((l) => {
    const i = l.indexOf(":");
    if (i < 1) throw new Error(`bad line ${l}`);
    const name = l.slice(0, i).split(";")[0]!;
    const raw = l.slice(i + 1);
    const value = ["SUMMARY", "LOCATION", "DESCRIPTION"].includes(name)
      ? raw.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c))
      : raw;
    if (["SUMMARY", "LOCATION", "DESCRIPTION"].includes(name) && /(^|[^\\])[;,]/.test(raw.replace(/\\\\/g, ""))) {
      throw new Error(`unescaped ; or , in ${name}`);
    }
    return { name, value };
  });
}

const START = zonedToUtc("2026-12-22", 10 * 60 + 15);
const END = zonedToUtc("2026-12-22", 11 * 60);
const LINK = "https://kobi.example/my/AbCdEfGhIjKlMnOpQrStUv";

describe("יומן גוגל", () => {
  it("קישור TEMPLATE עם זמני UTC, כותרת, כתובת והקישור האישי בתיאור", () => {
    const url = new URL(googleCalendarUrl({ serviceName: "רק שיער", start: START, end: END, link: LINK }));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("dates")).toBe("20261222T081500Z/20261222T090000Z");
    expect(url.searchParams.get("text")).toBe("רק שיער – קובי טולדנו עיצוב שיער");
    expect(url.searchParams.get("location")).toBe("הרב קוק 6, טבריה");
    expect(url.searchParams.get("details")).toBe(`לשינוי או ביטול התור (עד שעתיים לפני): ${LINK}`);
    // קידוד: בלי רווחים או עברית גולמיים, & ו-? בתוך ערכים מקודדים
    const raw = googleCalendarUrl({ serviceName: "שיער & זקן?", start: START, end: END, link: LINK });
    expect(raw).not.toMatch(/[\s\u0590-\u05ff]/);
    expect(new URL(raw).searchParams.get("text")).toBe("שיער & זקן? – קובי טולדנו עיצוב שיער");
  });

  it("שעון קיץ: עדיין UTC", () => {
    expect(utcStamp(zonedToUtc("2027-06-01", 9 * 60))).toBe("20270601T060000Z");
  });
});

describe("קובץ יומן (RFC 5545)", () => {
  const ics = () =>
    buildIcs({ uid: "abc123@kobi.example", stamp: new Date("2026-12-21T06:00:00Z"), sequence: 0, serviceName: "רק שיער", start: START, end: END, link: LINK });

  it("מבנה תקין, CRLF, שורות עד 75 אוקטטים, וכל השדות", () => {
    const props = parseIcs(ics());
    const get = (n: string) => props.filter((p) => p.name === n).map((p) => p.value);
    expect(props[0]).toEqual({ name: "BEGIN", value: "VCALENDAR" });
    expect(props.at(-1)).toEqual({ name: "END", value: "VCALENDAR" });
    expect(get("VERSION")).toEqual(["2.0"]);
    expect(get("PRODID")).toHaveLength(1);
    expect(get("BEGIN")).toEqual(["VCALENDAR", "VEVENT"]);
    expect(get("UID")).toEqual(["abc123@kobi.example"]);
    expect(get("DTSTAMP")).toEqual(["20261221T060000Z"]);
    expect(get("DTSTART")).toEqual(["20261222T081500Z"]);
    expect(get("DTEND")).toEqual(["20261222T090000Z"]);
    expect(get("SUMMARY")).toEqual(["רק שיער – קובי טולדנו עיצוב שיער"]);
    expect(get("LOCATION")).toEqual(["הרב קוק 6, טבריה"]);
    expect(get("GEO")).toEqual(["32.777420;35.510745"]);
    expect(get("DESCRIPTION")).toEqual([`לשינוי או ביטול התור (עד שעתיים לפני): ${LINK}`]);
    expect(get("URL")).toEqual([LINK]);
    expect(get("SEQUENCE")).toEqual(["0"]);
  });

  it("escape של \\ ; , ושורות חדשות", () => {
    expect(escapeIcsText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
    const tricky = buildIcs({ uid: "u", stamp: START, sequence: 2, serviceName: "x; y, z\\w\nשורה", start: START, end: END, link: LINK });
    const props = parseIcs(tricky);
    expect(props.find((p) => p.name === "SUMMARY")!.value).toBe(`x; y, z\\w\nשורה – ${eventTitle("").slice(3)}`);
    expect(props.find((p) => p.name === "SEQUENCE")!.value).toBe("2");
  });

  it("קיפול: עברית (2 בייט) ואמוג'י (4 בייט) לא נחתכים באמצע תו", () => {
    const long = `SUMMARY:${"תספורת ".repeat(30)}😀😀😀${"a".repeat(80)}`;
    const folded = foldIcsLine(long);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) {
      expect(enc.encode(p).length).toBeLessThanOrEqual(75);
      expect(p).not.toContain("\uFFFD");
    }
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(long);
    // שורה קצרה – בלי שינוי
    expect(foldIcsLine("VERSION:2.0")).toBe("VERSION:2.0");
    // בדיוק 75 אוקטטים – בלי קיפול; 76 – קיפול
    expect(foldIcsLine("X".repeat(75))).toBe("X".repeat(75));
    expect(foldIcsLine("X".repeat(76))).toBe(`${"X".repeat(75)}\r\n X`);
  });

  it("שם קובץ ASCII בלבד", () => {
    expect(icsFilename("2026-12-22")).toBe("kobi-toledano-2026-12-22.ics");
    expect(icsFilename('2026"; x')).toBe("kobi-toledano-2026.ics");
  });
});

/* ---------------- הנתיב /book/calendar.ics ---------------- */

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return holder.db;
    },
    ADMIN_SESSION_SECRET: "test-secret-test-secret-test-secret-123",
  },
}));

const NOW = zonedToUtc("2026-12-21", 8 * 60);
let raw: ReturnType<typeof createTestD1>["raw"];

describe("GET /book/calendar.ics", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    const t = createTestD1();
    holder.db = t.d1;
    raw = t.raw;
  });

  async function seed(status = "booked") {
    const code = generateManageCode();
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash, ics_sequence)
         VALUES (2, 'רק שיער', 45, 'ישראל ישראלי', '+972501234567', '2026-12-22T08:15:00Z', '2026-12-22T09:00:00Z', ?, ?, 3)`,
      )
      .run(status, await hashManageCode(code));
    return code;
  }

  async function get(path: string, ip = "198.51.100.7") {
    const { GET } = await import("../src/pages/book/calendar.ics");
    const url = new URL(`https://kobi.example${path}`);
    const request = new Request(url, { headers: { "CF-Connecting-IP": ip } });
    return GET({ request, url } as never) as Promise<Response>;
  }

  it("200: text/calendar, inline עם שם ASCII, no-store, noindex, no-referrer; תוכן תקין בלי פרטים אישיים", async () => {
    const code = await seed();
    const res = await get(`/book/calendar.ics?code=${code}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('inline; filename="kobi-toledano-2026-12-22.ics"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const body = await res.text();
    const props = parseIcs(body);
    const get1 = (n: string) => props.find((p) => p.name === n)?.value;
    expect(get1("DTSTART")).toBe("20261222T081500Z");
    expect(get1("DTEND")).toBe("20261222T090000Z");
    expect(get1("SEQUENCE")).toBe("3");
    expect(get1("URL")).toBe(`https://kobi.example/my/${code}`);
    expect(get1("DESCRIPTION")).toContain(`https://kobi.example/my/${code}`);
    // UID יציב, בלי הקוד ובלי פרטים אישיים
    const uid = get1("UID")!;
    expect(uid).toMatch(/^[0-9a-f]{32}@kobi\.example$/);
    expect(uid).not.toContain(code);
    const again = parseIcs(await (await get(`/book/calendar.ics?code=${code}`)).text()).find((p) => p.name === "UID")!.value;
    expect(again).toBe(uid);
    expect(body).not.toContain("ישראל ישראלי");
    expect(body).not.toContain("1234567");
  });

  it("הכתובת הבסיסית מהבקשה (staging / דומיין אמיתי)", async () => {
    const code = await seed();
    const { GET } = await import("../src/pages/book/calendar.ics");
    const url = new URL(`https://other.workers.dev/book/calendar.ics?code=${code}`);
    const res = (await GET({ request: new Request(url), url } as never)) as Response;
    expect(await res.text()).toContain(`URL:https://other.workers.dev/my/${code}`);
  });

  it("F10: תור שבוטל (ושעתו עוד לא הגיעה) → קובץ ביטול: אותו UID, SEQUENCE מהמסד, STATUS:CANCELLED", async () => {
    const active = await seed();
    const uidOf = (t: string) => /UID:(.*)\r\n/.exec(t)?.[1];
    const before = await (await get(`/book/calendar.ics?code=${active}`)).text();
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer', ics_sequence = 4").run();
    const res = await get(`/book/calendar.ics?code=${active}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(uidOf(body)).toBe(uidOf(before));
    expect(body).toContain("SEQUENCE:4\r\n");
    expect(body).toContain("STATUS:CANCELLED\r\n");
    expect(body).toContain("TRANSP:TRANSPARENT\r\n");
    expect(body).toContain("SUMMARY:בוטל: ");
    expect(before).toContain("STATUS:CONFIRMED\r\n");
    // אחרי שהשעה עברה – כבר לא רלוונטי
    vi.setSystemTime(new Date("2026-12-22T08:30:00Z"));
    expect((await get(`/book/calendar.ics?code=${active}`, "198.51.100.10")).status).toBe(404);
    vi.setSystemTime(NOW);
  });

  it("קוד שגוי / חסר / תור שעבר → 404", async () => {
    for (const p of [`/book/calendar.ics?code=${generateManageCode()}`, "/book/calendar.ics", "/book/calendar.ics?code=x", "/book/calendar.ics?id=1"]) {
      const res = await get(p, "198.51.100.8");
      expect(res.status, p).toBe(404);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    const past = await seed();
    vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
    expect((await get(`/book/calendar.ics?code=${past}`, "198.51.100.9")).status).toBe(404);
    vi.setSystemTime(NOW);
  });

  it(`ניחוש קודים: אחרי ${MANAGE_CODE_RATE_LIMIT.limit} כושלים בדקה – 429, גם עם קוד נכון`, async () => {
    const code = await seed();
    for (let i = 0; i < MANAGE_CODE_RATE_LIMIT.limit; i++) expect((await get(`/book/calendar.ics?code=${generateManageCode()}`, "192.0.2.9")).status).toBe(404);
    const res = await get(`/book/calendar.ics?code=${code}`, "192.0.2.9");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
