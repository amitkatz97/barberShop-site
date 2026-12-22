import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTENT_FALLBACK_MS, startIntentFallback } from "../src/lib/calendar-fallback";

const WEB = "https://calendar.google.com/calendar/render?action=TEMPLATE&text=x";

function fakeEnv() {
  const listeners = new Map<string, Set<() => void>>();
  const on = (t: string, f: () => void) => (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f);
  const off = (t: string, f: () => void) => listeners.get(t)?.delete(f);
  const doc = { visibilityState: "visible" as DocumentVisibilityState, addEventListener: on, removeEventListener: off };
  const win = { addEventListener: on, removeEventListener: off, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) };
  const navigate = vi.fn();
  const fire = (t: string) => listeners.get(t)?.forEach((f) => f());
  const count = () => [...listeners.values()].reduce((n, s) => n + s.size, 0);
  return { env: { doc, win, navigate } as unknown as Parameters<typeof startIntentFallback>[1], doc, navigate, fire, count };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("חזרה לדפדפן כשקישור ה-intent לא פתח כלום (אנדרואיד, דפדפן בתוך אפליקציה)", () => {
  it("הדף נשאר גלוי ובפוקוס → אחרי 1.5 שניות עוברים לקישור בדפדפן", () => {
    const f = fakeEnv();
    startIntentFallback(WEB, f.env);
    vi.advanceTimersByTime(INTENT_FALLBACK_MS - 1);
    expect(f.navigate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(f.navigate).toHaveBeenCalledWith(WEB);
    expect(INTENT_FALLBACK_MS).toBe(1500);
    expect(f.count()).toBe(0);
  });

  it.each(["blur", "pagehide"])("נפתחה אפליקציה / בוחר / ניווט (%s) → לא עוברים", (ev) => {
    const f = fakeEnv();
    startIntentFallback(WEB, f.env);
    f.fire(ev);
    vi.advanceTimersByTime(INTENT_FALLBACK_MS);
    expect(f.navigate).not.toHaveBeenCalled();
  });

  it("הדף הוסתר (האפליקציה נפתחה) וחזר לפני הזמן → לא עוברים", () => {
    const f = fakeEnv();
    startIntentFallback(WEB, f.env);
    f.doc.visibilityState = "hidden";
    f.fire("visibilitychange");
    f.doc.visibilityState = "visible";
    f.fire("visibilitychange");
    vi.advanceTimersByTime(INTENT_FALLBACK_MS);
    expect(f.navigate).not.toHaveBeenCalled();
  });

  it("ביטול ידני → לא עוברים ומנקים מאזינים", () => {
    const f = fakeEnv();
    const cancel = startIntentFallback(WEB, f.env);
    cancel();
    expect(f.count()).toBe(0);
    vi.advanceTimersByTime(INTENT_FALLBACK_MS);
    expect(f.navigate).not.toHaveBeenCalled();
  });
});
