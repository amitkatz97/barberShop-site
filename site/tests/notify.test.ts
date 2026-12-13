import { describe, expect, it, vi } from "vitest";
import { createNotifier, MemoryOutboxSink, MockSmsProvider } from "../src/lib/notify";
import { maskRecipient } from "../src/lib/notify/mock";

describe("ספק הודעות מדומה", () => {
  it("לא שולח החוצה, רק שומר ב-outbox", async () => {
    const sink = new MemoryOutboxSink();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const n = createNotifier({ NOTIFY_MODE: "mock" }, sink);

    const r1 = await n.sms.send({ to: "972501234567", body: "קוד האימות שלך: 123456" });
    const r2 = await n.email.send({ to: "barber@example.com", subject: "תור חדש", text: "פרטים" });
    const r3 = await n.push.send({ endpoint: "https://push.example/abc", p256dh: "x", auth: "y" }, { title: "תור חדש", body: "פרטים" });

    expect([r1.ok, r2.ok, r3.ok]).toEqual([true, true, true]);
    expect(sink.entries.map((e) => e.channel)).toEqual(["sms", "email", "push"]);
    expect(sink.entries.every((e) => e.provider === "mock")).toBe(true);
    // בלוג הטלפון מוסתר
    expect(log.mock.calls.flat().join(" ")).not.toContain("972501234567");
    log.mockRestore();
  });

  it("מדמה כישלון ספק", async () => {
    const sink = new MemoryOutboxSink();
    const sms = new MockSmsProvider({ sink, log: false });
    sms.failNext = 1;
    expect((await sms.send({ to: "972501234567", body: "x" })).ok).toBe(false);
    expect((await sms.send({ to: "972501234567", body: "x" })).ok).toBe(true);
    expect(sink.entries.map((e) => e.status)).toEqual(["failed", "sent"]);
  });

  it("מסרב למצב שלא מומש", () => {
    expect(() => createNotifier({ NOTIFY_MODE: "real" })).toThrow();
  });

  it("מסתיר נמען בלוג", () => {
    expect(maskRecipient("972501234567")).toBe("***4567");
  });
});
