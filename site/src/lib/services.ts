/**
 * F8 – סוגי תספורת: טיפוס, ולידציה וגישה למסד (טבלת services).
 *
 * כללים (requirements F8):
 * - שם ומשך חובה. מחיר אופציונלי: ריק = NULL = לא מוצג שום אזכור של מחיר.
 * - "הסתרה" = active = 0. אין מחיקה (תורים קיימים מפנים לסוג).
 * - שינוי משך לא נוגע בתורים: כל תור שומר עותק של השם והמשך (appointments.service_name / duration_min),
 *   והעדכון כאן משנה רק את טבלת services.
 */

export interface Service {
  id: number;
  name: string;
  description: string | null;
  durationMin: number;
  /** מחיר בשקלים שלמים, או null כשאין מחיר. */
  price: number | null;
  sortOrder: number;
  active: boolean;
}

export type ServiceInput = Omit<Service, "id">;

export const LIMITS = {
  nameMax: 40,
  descriptionMax: 80,
  durationMin: 5,
  durationMax: 240,
  /** משבצות התורים הן של 5 דקות (appointment_slots), ולכן המשך בקפיצות של 5. */
  durationStep: 5,
  priceMin: 1,
  priceMax: 10_000,
  sortMin: 1,
  sortMax: 999,
} as const;

export type ServiceField = "name" | "description" | "durationMin" | "price" | "sortOrder";

/** ערכי הטופס כפי שהוקלדו (כדי להחזיר אותם לטופס כשיש שגיאה). */
export interface ServiceFormValues {
  name: string;
  description: string;
  durationMin: string;
  price: string;
  sortOrder: string;
  hidden: boolean;
}

export type ValidationResult =
  | { ok: true; value: ServiceInput }
  | { ok: false; errors: Partial<Record<ServiceField, string>>; values: ServiceFormValues };

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** ספרות בלבד (גם ספרות "רחבות"/ערביות-הודיות שמקלדות מסוימות מכניסות). */
function normalizeDigits(s: string): string {
  return s
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\uFF10-\uFF19]/g, (d) => String(d.charCodeAt(0) - 0xff10));
}

function parseInteger(raw: string): number | null {
  const s = normalizeDigits(raw.trim());
  if (!/^\d{1,6}$/.test(s)) return null;
  return Number(s);
}

export function formValuesFrom(get: (key: string) => unknown): ServiceFormValues {
  return {
    name: str(get("name")),
    description: str(get("description")),
    durationMin: str(get("durationMin")),
    price: str(get("price")),
    sortOrder: str(get("sortOrder")),
    hidden: get("hidden") === "on" || get("hidden") === "1",
  };
}

export function serviceToFormValues(s: Service): ServiceFormValues {
  return {
    name: s.name,
    description: s.description ?? "",
    durationMin: String(s.durationMin),
    price: s.price === null ? "" : String(s.price),
    sortOrder: String(s.sortOrder),
    hidden: !s.active,
  };
}

export function validateService(values: ServiceFormValues): ValidationResult {
  const errors: Partial<Record<ServiceField, string>> = {};

  const name = values.name.replace(/\s+/g, " ").trim();
  if (!name) errors.name = "צריך שם לסוג התספורת.";
  else if (name.length > LIMITS.nameMax) errors.name = `השם ארוך מדי. עד ${LIMITS.nameMax} תווים.`;

  const descriptionRaw = values.description.replace(/\s+/g, " ").trim();
  if (descriptionRaw.length > LIMITS.descriptionMax)
    errors.description = `התיאור ארוך מדי. עד ${LIMITS.descriptionMax} תווים.`;
  const description = descriptionRaw || null;

  let durationMin = 0;
  if (!values.durationMin.trim()) errors.durationMin = "צריך משך בדקות.";
  else {
    const d = parseInteger(values.durationMin);
    if (d === null) errors.durationMin = "משך במספר שלם של דקות, למשל 30.";
    else if (d < LIMITS.durationMin || d > LIMITS.durationMax)
      errors.durationMin = `משך בין ${LIMITS.durationMin} ל-${LIMITS.durationMax} דקות.`;
    else if (d % LIMITS.durationStep !== 0) errors.durationMin = "משך בקפיצות של 5 דקות, למשל 30 או 45.";
    else durationMin = d;
  }

  let price: number | null = null;
  const priceRaw = values.price.replace(/[₪\s,]/g, "").replace(/ש"ח|שח/g, "");
  if (priceRaw) {
    const p = parseInteger(priceRaw);
    if (p === null) errors.price = "מחיר בשקלים שלמים, בלי אגורות. למשל 80.";
    else if (p < LIMITS.priceMin || p > LIMITS.priceMax)
      errors.price = `מחיר בין ${LIMITS.priceMin} ל-${LIMITS.priceMax.toLocaleString("en-US")} ₪. כדי לא להציג מחיר, השאר ריק.`;
    else price = p;
  }

  let sortOrder = 0;
  if (!values.sortOrder.trim()) errors.sortOrder = "צריך מספר לסדר התצוגה.";
  else {
    const o = parseInteger(values.sortOrder);
    if (o === null || o < LIMITS.sortMin || o > LIMITS.sortMax)
      errors.sortOrder = `סדר תצוגה במספר שלם בין ${LIMITS.sortMin} ל-${LIMITS.sortMax}.`;
    else sortOrder = o;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors, values };
  return { ok: true, value: { name, description, durationMin, price, sortOrder, active: !values.hidden } };
}

export const DUPLICATE_NAME_ERROR = "כבר יש סוג תספורת בשם הזה (אולי מוסתר). בחר שם אחר, או ערוך את הקיים.";

/* ---------------- תצוגה ---------------- */

/** תיאור קצר לשורת הסיכום באדמין: "45 דקות · ₪80" או "45 דקות · בלי מחיר". */
export function summaryLine(s: Pick<Service, "durationMin" | "price">): string {
  return `${s.durationMin} דקות · ${s.price === null ? "בלי מחיר" : `₪${s.price}`}`;
}

/** סדר תצוגה: sortOrder ואז id (שוויון בסדר לא משנה את הסדר בין טעינות). */
export function sortServices<T extends Pick<Service, "sortOrder" | "id">>(list: T[]): T[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

export function activeOnly<T extends Pick<Service, "active" | "sortOrder" | "id">>(list: T[]): T[] {
  return sortServices(list.filter((s) => s.active));
}

/* ---------------- מסד נתונים ---------------- */

interface ServiceRow {
  id: number;
  name: string;
  description: string | null;
  duration_min: number;
  price_ils: number | null;
  sort_order: number;
  active: number;
}

export function rowToService(r: ServiceRow): Service {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    durationMin: r.duration_min,
    price: r.price_ils,
    sortOrder: r.sort_order,
    active: r.active === 1,
  };
}

const COLUMNS = "id, name, description, duration_min, price_ils, sort_order, active";

export async function listServices(db: D1Database): Promise<Service[]> {
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM services ORDER BY sort_order, id`).all<ServiceRow>();
  return results.map(rowToService);
}

/** מה שהלקוחות רואים: רק פעילים, לפי סדר התצוגה. */
export async function listActiveServices(db: D1Database): Promise<Service[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM services WHERE active = 1 ORDER BY sort_order, id`)
    .all<ServiceRow>();
  return results.map(rowToService);
}

export async function getService(db: D1Database, id: number): Promise<Service | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM services WHERE id = ?1`).bind(id).first<ServiceRow>();
  return row ? rowToService(row) : null;
}

export async function nextSortOrder(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM services").first<{ n: number }>();
  return Math.min(row?.n ?? 1, LIMITS.sortMax);
}

function isDuplicateName(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg) && /services\.name/.test(msg);
}

export type WriteResult = { ok: true; id: number } | { ok: false; reason: "duplicate_name" | "not_found" };

export async function createService(db: D1Database, input: ServiceInput): Promise<WriteResult> {
  try {
    const row = await db
      .prepare(
        `INSERT INTO services (name, description, duration_min, price_ils, sort_order, active)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id`,
      )
      .bind(input.name, input.description, input.durationMin, input.price, input.sortOrder, input.active ? 1 : 0)
      .first<{ id: number }>();
    return { ok: true, id: row!.id };
  } catch (err) {
    if (isDuplicateName(err)) return { ok: false, reason: "duplicate_name" };
    throw err;
  }
}

/** מעדכן רק את טבלת services. תורים קיימים לא משתנים (יש להם עותק של השם והמשך). */
export async function updateService(db: D1Database, id: number, input: ServiceInput): Promise<WriteResult> {
  try {
    const res = await db
      .prepare(
        `UPDATE services
         SET name = ?1, description = ?2, duration_min = ?3, price_ils = ?4, sort_order = ?5, active = ?6,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?7`,
      )
      .bind(input.name, input.description, input.durationMin, input.price, input.sortOrder, input.active ? 1 : 0, id)
      .run();
    if (!res.meta.changes) return { ok: false, reason: "not_found" };
    return { ok: true, id };
  } catch (err) {
    if (isDuplicateName(err)) return { ok: false, reason: "duplicate_name" };
    throw err;
  }
}
