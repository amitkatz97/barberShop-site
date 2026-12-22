/**
 * F5, אנדרואיד: דפדפנים בתוך אפליקציות (וואטסאפ, אינסטגרם, פייסבוק...) לא תמיד מבינים קישור intent:
 * ולא פותחים כלום. אחרי לחיצה על "שמור ביומן גוגל", אם הדף עדיין גלוי ובפוקוס אחרי ~1.5 שניות
 * (לא נפתחה אפליקציה, לא הופיע בוחר אפליקציות ולא עברנו לדף אחר) – עוברים לקישור הרגיל של יומן גוגל בדפדפן.
 * רץ בדפדפן (CalendarButtons). הפרמטרים מוזרקים כדי שאפשר לבדוק בלי DOM.
 */
export const INTENT_FALLBACK_MS = 1500;

interface FallbackEnv {
  doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  win: Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout">;
  navigate: (url: string) => void;
}

/** מתחיל המתנה אחרי לחיצה על קישור intent. מחזיר פונקציה לביטול. */
export function startIntentFallback(webUrl: string, { doc, win, navigate }: FallbackEnv, ms = INTENT_FALLBACK_MS): () => void {
  let left = false;
  const onLeave = () => {
    left = true;
  };
  const onVisibility = () => {
    if (doc.visibilityState === "hidden") left = true;
  };
  const cleanup = () => {
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pagehide", onLeave);
    win.removeEventListener("blur", onLeave);
  };
  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pagehide", onLeave);
  // אפליקציה שנפתחה או בוחר אפליקציות של המערכת לוקחים את הפוקוס מהדף
  win.addEventListener("blur", onLeave);
  win.setTimeout(() => {
    cleanup();
    if (!left && doc.visibilityState === "visible") navigate(webUrl);
  }, ms);
  return () => {
    left = true;
    cleanup();
  };
}
