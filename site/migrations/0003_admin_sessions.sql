-- F8: התחברות אדמין + ניהול סוגי תספורת.
-- תואם לאחור: טבלה חדשה ואינדקס חדש בלבד. הקוד הקודם לא משתמש באף אחד מהם.

-- סשנים של הספר. העוגייה מחזיקה טוקן אקראי (256 ביט); כאן נשמר רק HMAC שלו
-- (עם הסוד ADMIN_SESSION_SECRET). יציאה = מחיקת השורה. החלפת הסוד מנתקת את כל הסשנים.
CREATE TABLE admin_sessions (
  token_hash  TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at  TEXT NOT NULL
);
CREATE INDEX idx_admin_sessions_expires ON admin_sessions (expires_at);

-- מניעת שני סוגי תספורת באותו שם (גם מוסתרים). השמות ב-0002 שונים זה מזה.
CREATE UNIQUE INDEX ux_services_name ON services (name);
