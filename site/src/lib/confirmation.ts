/**
 * F4/F5: גישה לתור לפי הקוד האישי במסך האישור ובקובץ היומן. אותם כללים בשני המקומות:
 * הגבלה של 20 ניסיונות כושלים בדקה ל-IP (findByManageCode), ורק תור פעיל שעוד לא נגמר.
 */
import { getDb } from "./db";
import { bookingEnv } from "./booking-runtime";
import { clientIp } from "./admin/auth";
import { findByManageCode, ipBucket, type ManagedAppointment } from "./manage-code";

export type ActiveLookup =
  | { kind: "found"; appointment: ManagedAppointment }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterSec: number };

export async function lookupActiveAppointment(request: Request, code: string | null, now: Date): Promise<ActiveLookup> {
  const lookup = await findByManageCode(
    getDb(),
    code,
    await ipBucket("manage-code", clientIp(request), bookingEnv().ipSecret),
    now,
  );
  if (lookup.kind === "rate_limited") return lookup;
  // רק תור פעיל שעוד לא נגמר; אחרת "לא נמצא", בלי לפרט למה
  if (lookup.kind === "found" && lookup.appointment.status === "booked" && Date.parse(lookup.appointment.ends_at) > now.getTime()) {
    return lookup;
  }
  return { kind: "not_found" };
}
