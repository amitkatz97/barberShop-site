import type { PushMessage, PushProvider, PushSubscriptionRecord, SendResult } from "../notify/types";
import { sendWebPush, type VapidKeys } from "./webpush";

/**
 * F6: ספק push אמיתי – Web Push סטנדרטי (בלי ספק חיצוני ובלי עלות). ההודעה נשלחת כ-JSON מוצפן,
 * וה-service worker (public/admin-sw.js) מציג אותה.
 */
export class WebPushProvider implements PushProvider {
  readonly name = "webpush";
  constructor(
    private readonly vapid: VapidKeys,
    private readonly opts: { fetchImpl?: typeof fetch } = {},
  ) {}

  async send(sub: PushSubscriptionRecord, m: PushMessage, o: { timeoutMs?: number } = {}): Promise<SendResult> {
    const payload = JSON.stringify({ title: m.title, body: m.body, url: m.url ?? "/admin", tag: m.tag });
    const r = await sendWebPush(sub, payload, this.vapid, { fetchImpl: this.opts.fetchImpl, timeoutMs: o.timeoutMs });
    return {
      ok: r.outcome === "sent",
      gone: r.outcome === "gone",
      status: r.status ?? undefined,
      error: r.outcome === "sent" ? undefined : `HTTP ${r.status ?? "network error"}`,
    };
  }
}
