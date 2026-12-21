/**
 * הגבלת קצב בחלונות זמן קבועים, על טבלת rate_limits (migrations/0001).
 * כל קריאה ל-hit סופרת ניסיון אחד. ההגדלה אטומית (upsert אחד), כך שבקשות מקבילות לא "מדלגות" על המונה.
 */

export interface RateLimitRule {
  /** אורך החלון בשניות. */
  windowSec: number;
  /** מספר הניסיונות המותר בחלון. הניסיון ה-(limit+1) נחסם. */
  limit: number;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  /** כמה שניות עד שהחלון מתאפס. */
  retryAfterSec: number;
}

export function windowStart(now: Date, windowSec: number): Date {
  const ms = windowSec * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function hitRateLimit(
  db: D1Database,
  bucket: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<RateLimitResult> {
  const start = windowStart(now, rule.windowSec);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(bucket, iso(start))
    .first<{ count: number }>();
  const count = row?.count ?? 1;
  const retryAfterSec = Math.max(1, Math.ceil((start.getTime() + rule.windowSec * 1000 - now.getTime()) / 1000));
  return { allowed: count <= rule.limit, count, retryAfterSec };
}

/** מוחק רישומי הגבלה בני יותר מ-24 שעות (פרטיות, requirements: "רישומי הגבלה נמחקים אחרי 24 שעות"). */
export async function purgeOldRateLimits(db: D1Database, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  await db.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(iso(cutoff)).run();
}
