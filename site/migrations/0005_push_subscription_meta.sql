-- F6: מנויי push של הספר – שדות לתצוגה ולתחזוקה ברשימת המכשירים במסך "התראות".
-- תואם לאחור: עמודות חדשות שמותר להן להיות ריקות. הטבלה push_subscriptions עצמה כבר קיימת (0001).
ALTER TABLE push_subscriptions ADD COLUMN label TEXT;           -- "אייפון · ספארי" (מה-User-Agent, בלי פרטים מזהים)
ALTER TABLE push_subscriptions ADD COLUMN last_success_at TEXT; -- ההתראה האחרונה שנמסרה לשרת ה-push
