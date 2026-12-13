-- סכמה ראשונית – שלד בלבד, בלי לוגיקה.
-- זמנים: מחרוזות ISO-8601 ב-UTC (למשל 2026-12-20T07:30:00Z). המרה לשעון ישראל נעשית בקוד.
-- שעות שבועיות נשמרות בדקות מחצות לפי שעון ישראל (שעון קיר), כי הן חוזרות כל שבוע.
-- טלפונים: בפורמט בינלאומי בלי סימנים (972501234567).


-- F8: סוגי תספורת
CREATE TABLE services (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  description   TEXT,
  duration_min  INTEGER NOT NULL CHECK (duration_min > 0),
  price_ils     INTEGER CHECK (price_ils IS NULL OR price_ils >= 0), -- NULL = אין מחיר, לא מוצג כלל
  sort_order    INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- F7: שעות קבועות לכל יום בשבוע. כמה טווחים ביום = כמה שורות.
CREATE TABLE weekly_hours (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 = ראשון
  start_min  INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min    INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (end_min > start_min)
);
CREATE INDEX idx_weekly_hours_weekday ON weekly_hours (weekday);

-- F7: חסימות חד-פעמיות (יום שלם או טווח שעות)
CREATE TABLE availability_blocks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  starts_at   TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  reason      TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_availability_blocks_range ON availability_blocks (starts_at, ends_at);

-- F4, F9, F10: תורים
-- שם ומשך התספורת נשמרים בתור עצמו, כדי ששינוי ב-F8 לא ישנה תורים קיימים.
CREATE TABLE appointments (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id         INTEGER REFERENCES services (id),
  service_name       TEXT    NOT NULL,
  duration_min       INTEGER NOT NULL CHECK (duration_min > 0),
  customer_name      TEXT    NOT NULL,
  customer_phone     TEXT    NOT NULL,
  starts_at          TEXT    NOT NULL,
  ends_at            TEXT    NOT NULL,
  status             TEXT    NOT NULL DEFAULT 'booked'
                       CHECK (status IN ('booked', 'cancelled_by_customer', 'cancelled_by_shop')),
  manage_code_hash   TEXT    NOT NULL UNIQUE, -- גיבוב של הקוד האישי (/my/<קוד>), הקוד עצמו לא נשמר
  ics_sequence       INTEGER NOT NULL DEFAULT 0, -- עולה בכל שינוי (F10, עדכון יומן)
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  cancelled_at       TEXT,
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_appointments_starts_at ON appointments (starts_at);
CREATE INDEX idx_appointments_phone ON appointments (customer_phone, starts_at);

-- מניעת תור כפול (F4): כל תור פעיל תופס משבצות של 5 דקות. המפתח הייחודי מונע חפיפה
-- גם בבקשות מקבילות. ביטול = מחיקת המשבצות; שינוי = הכנסה ומחיקה ב-batch אחד (אטומי ב-D1).
-- הצעה למפתח; אפשר להחליף בגישה אחרת ב-F4.
CREATE TABLE appointment_slots (
  slot_start      TEXT    PRIMARY KEY,
  appointment_id  INTEGER NOT NULL REFERENCES appointments (id) ON DELETE CASCADE
);
CREATE INDEX idx_appointment_slots_appt ON appointment_slots (appointment_id);

-- F10: מכשירים מזוהים (עוגייה עם מזהה אקראי; בשרת רק גיבוב)
CREATE TABLE devices (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash    TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_seen_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_devices_last_seen ON devices (last_seen_at);

CREATE TABLE device_appointments (
  device_id       INTEGER NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  appointment_id  INTEGER NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (device_id, appointment_id)
);

-- F10: קודי אימות ב-SMS (רק גיבוב; נמחקים אחרי 24 שעות)
CREATE TABLE verification_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT    NOT NULL,
  code_hash   TEXT    NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT    NOT NULL,
  used_at     TEXT,
  revoked_at  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_verification_codes_phone ON verification_codes (phone, created_at);

-- F10 + אבטחה: מוני הגבלת קצב (לפי טלפון / IP / כלל-אתרי; נמחקים אחרי 24 שעות)
CREATE TABLE rate_limits (
  bucket        TEXT    NOT NULL, -- למשל 'sms:phone:<hash>', 'sms:ip:<hash>', 'sms:global'
  window_start  TEXT    NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

-- F6: מנויי push של הספר (Web Push)
CREATE TABLE push_subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- תיבת יוצא של הודעות (SMS / מייל / push). בספק המדומה זה המקום שבו ההודעות "נשלחות".
-- גם בספק אמיתי משמש לתיעוד מצב השליחה. נמחק אחרי 24 שעות (פרטיות).
CREATE TABLE notification_outbox (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  channel      TEXT NOT NULL CHECK (channel IN ('sms', 'email', 'push')),
  provider     TEXT NOT NULL, -- 'mock' עד שער 3
  recipient    TEXT NOT NULL,
  subject      TEXT,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  error        TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_notification_outbox_created ON notification_outbox (created_at);
