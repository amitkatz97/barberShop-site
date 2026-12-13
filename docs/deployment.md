# פריסה – קובי טולדנו עיצוב שיער

נכתב על ידי DevOps. עודכן: 2026-12-13 (שלד, שלב 2).

אין כאן סודות. מפתחות API נשמרים רק כסודות בפלטפורמה של Cloudflare, ולא בקוד, בצ'אט או במסמכים.

## מצב נוכחי

| סביבה | מצב | כתובת |
|---|---|---|
| מקומית | עובדת (dev + preview + D1 מקומי) | http://localhost:4321 |
| staging | **לא נפרסה.** חסר חשבון Cloudflare (ראו "מה צריך מהבעלים") | תהיה `kobi-toledano-site-staging.<subdomain>.workers.dev` |
| production | לא קיימת. רק אחרי שער 3 ובאישור הבעלים | תיקבע עם הדומיין |

## הסטאק בפועל (ומה השתנה מול "Pages")

- Astro 7.5 + `@astrojs/cloudflare` 15. TypeScript.
- **Cloudflare Workers עם Static Assets**, ולא Cloudflare Pages. בגרסה הנוכחית האדפטר של Astro פורס רק ל-Workers.
  לבעלים זה לא משנה כלום: אותו ספק, אותו מסלול חינמי, כתובת `workers.dev` זמנית במקום `pages.dev`.
- ההגדרות של Cloudflare נמצאות ב-`site/cloudflare.config.ts`, ולא ב-`wrangler.jsonc`. זה הפורמט החדש שהאדפטר דורש.
  הכלי לפריסה הוא ה-CLI החדש `cf` (חבילת npm `cf`), והוא מותקן כתלות פיתוח בפרויקט.
- מסד נתונים: D1. המזהים שלו נמצאים ב-`site/d1-databases.json` (הם לא סודיים). כרגע יש שם מזהים מקומיים זמניים.
- דפים ציבוריים נבנים מראש כקבצים סטטיים. בשרת רצים רק `/my/[code]`, `/admin`, `/api/health` ו-`/sitemap.xml`.

## הרצה מקומית

דרישות: Node 22.23.4 ומעלה.

```bash
cd site
npm install
npm run db:migrate:local   # יוצר את הטבלאות ב-D1 מקומי (.cloudflare/state)
npm run dev                # http://localhost:4321
```

| פקודה | מה היא עושה |
|---|---|
| `npm run dev` | שרת פיתוח (רץ בתוך workerd, כמו ב-Cloudflare) |
| `npm run build` | בנייה אל `site/.cloudflare/output` (פורמט Build Output של Cloudflare) |
| `npm run preview` | מריץ את הבנייה מקומית. לעצירה: `npx astro preview stop` |
| `npm run check` / `npm run lint` | בדיקת טיפוסים (`astro check`) |
| `npm test` | build ואחריו בדיקות vitest: דף הבית נבנה, ספקי הודעות מדומים, פרטי עסק |
| `npm run db:migrate:local` | מיגרציות D1 מקומיות |
| `npm run db:migrate:staging` | מיגרציות D1 ב-staging (דורש התחברות) |
| `npm run deploy:staging` | בנייה ופריסה ל-staging (דורש התחברות) |
| `npm run placeholders` | מייצר מחדש את התמונות הזמניות. **אל תריצו אחרי שהגיעו תמונות אמיתיות**, כי הפקודה דורסת אותן |

בדיקת זמינות: `GET /api/health` מחזיר `{"ok":true,"env":"staging","db":"ok","schema":"ok"}`, או 503 כשיש תקלה.

## סביבות ומצבים (mode)

ב-`cloudflare.config.ts` נבחרת הסביבה לפי `--mode`:

- כל mode שאינו `live` (גם בלי `--mode` בכלל) פורס ל-**staging**: Worker בשם `kobi-toledano-site-staging` ו-DB בשם `kobi-toledano-db-staging`.
- רק `--mode live` פורס ל-**production**: `kobi-toledano-site` ו-`kobi-toledano-db`.
  כך פריסה שנעשתה בטעות לא נוגעת ב-production. לאוויר עולים רק אחרי שער 3 ובאישור מפורש של הבעלים.

## פריסה ראשונה ל-staging (כשיהיה חשבון)

```bash
cd site
npx cf auth login                     # או משתנה סביבה CLOUDFLARE_API_TOKEN (טוקן עם הרשאות Workers + D1 בלבד)
npx cf d1 create                      # יוצרים DB בשם kobi-toledano-db-staging. הפלט מחזיר ID
# מעדכנים את staging.id ב-site/d1-databases.json ל-ID שהתקבל (לא סוד) ועושים commit
npm run db:migrate:staging            # יוצר טבלאות ומכניס 4 סוגי תספורת
npm run deploy:staging                # = cf deploy --mode staging
curl https://<כתובת workers.dev>/api/health
```

אחרי ההכנה הזו, כל פריסה הבאה היא פקודה אחת: `npm run deploy:staging`.
(את הפרמטרים המדויקים של `cf d1 create` צריך לבדוק עם `npx cf d1 create --help` בזמן ההקמה. לא בדקתי מול חשבון אמיתי.)

**פריסה אוטומטית מ-Git:** אחרי שהפריסה הידנית תעבוד, נחבר את הריפו ל-Workers Builds של Cloudflare (ענף `main` פורס ל-staging), או ל-GitHub Action שמריץ `npm test && npm run deploy:staging` עם `CLOUDFLARE_API_TOKEN` כסוד של הריפו. זה לא הוגדר עדיין, כי צריך חשבון.

**חזרה אחורה:** כל פריסה יוצרת גרסה של ה-Worker. אפשר לחזור לגרסה קודמת מהדשבורד (Workers > Deployments) או דרך ה-CLI (`npx cf cli search "rollback worker deployment"`). מיגרציות D1 לא מתבטלות בחזרה כזו, ולכן כל מיגרציה צריכה להיות תואמת לאחור.

## משתני סביבה וסודות

| שם | סוג | מתי | ערך |
|---|---|---|---|
| `DB` | D1 binding | עכשיו | מוגדר ב-config |
| `APP_ENV` | טקסט | עכשיו | `staging` / `production` (ב-config) |
| `NOTIFY_MODE` | טקסט | עכשיו | `mock`. ספק אמיתי רק אחרי אישור |
| `PUBLIC_SITE_URL` | משתנה בנייה | שער 3 | הדומיין. כשהוא מוגדר: robots מאפשר סריקה ונוצר canonical |
| `SMS_API_KEY` (+ שם השולח) | סוד | שער 3 | ספק SMS, אחרי שהבעלים יאשר ספק ועלות |
| `EMAIL_API_KEY` | סוד | F6 | שירות מייל לגיבוי ההתראות |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | סוד (הפרטי) | F6 | Web Push לספר. מייצרים בעצמנו, בחינם |
| `ADMIN_*` (סיסמה/גיבוב, מפתח חתימה ל-session) | סוד | F8 | התחברות אדמין |
| `HASH_SECRET` | סוד | F10 | pepper לגיבוב קודים, מזהי מכשיר ו-IP |
| `OPS_EMAIL` | טקסט | F10 | כתובת התפעול של הסוכנות |

את הסודות מגדירים בפלטפורמה (`cf` או הדשבורד), ומצהירים עליהם ב-`cloudflare.config.ts` עם `bindings.secret()` רק כשמחברים את השירות. לפיתוח מקומי שמים אותם ב-`site/.dev.vars`, שלא נכנס ל-git.

## עלויות צפויות (לאישור בשער 3)

> **לא אומת מול מקור רשמי.** לסביבה הזו לא הייתה גישה לאתר של Cloudflare. הנתונים כאן מבוססים על המחירון המוכר לי, ולכן הם עלולים להיות לא מעודכנים. צריך לאמת מול המקורות לפני שער 3.

| שירות | מה הוא נותן | עלות צפויה | מקור לאימות |
|---|---|---|---|
| Cloudflare Workers (Free) | אחסון ושרת. קבצים סטטיים ללא הגבלה, ועד כ-100,000 בקשות דינמיות ביום | 0 ₪ | https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare D1 (Free) | מסד נתונים. עד כ-5GB, כ-5 מיליון שורות נקראות וכ-100 אלף נכתבות ביום | 0 ₪ | https://developers.cloudflare.com/d1/platform/pricing/ |
| Workers Paid (רק אם נחרוג) | מגבלות גבוהות יותר, ושחזור D1 ל-30 יום במקום 7 | כ-5 דולר לחודש | אותם קישורים |
| דומיין `.co.il` | כתובת האתר | בערך 50–100 ₪ לשנה, תלוי ברשם | לבדוק ברשם שייבחר (שער 3) |
| ספק SMS | קוד אימות ואישור תור | לפי הודעה. ייבדק ויוצג לאישור | שער 3 |
| שירות מייל | גיבוי ההתראות לספר | צפוי חינם במסלול בסיסי. ייבדק | F6 |

לאתר בגודל הזה המסלול החינמי של Cloudflare צפוי להספיק.

## מה צריך מהבעלים כדי לפרוס ל-staging

1. **חשבון Cloudflare בשם הלקוח** (עדיף). פותחים בחינם ב-dash.cloudflare.com עם מייל של העסק, ומוסיפים את הסוכנות כחבר בחשבון (Members). אפשרות אחרת היא חשבון של הסוכנות, ואז מעבירים בעלות לפני העלייה לאוויר.
2. מהחשבון: **API Token** עם הרשאות Workers Scripts:Edit ו-D1:Edit בלבד. את הטוקן לא שולחים בצ'אט. הוא נכנס ישירות כסוד ב-CI, או ש-devops מתחבר עם `cf auth login`.
3. אין עלות ואין צורך בכרטיס אשראי במסלול החינמי (לאמת בפתיחת החשבון).

## גיבוי וניטור (מתוכנן)

- **גיבוי:** D1 Time Travel מאפשר שחזור לכל נקודה ב-7 הימים האחרונים במסלול החינמי (לאמת). בנוסף, לפני העלייה לאוויר: ייצוא יומי (`d1 export`) מ-cron או מ-GitHub Action לאחסון נפרד, ובדיקת שחזור אחת.
- **ניטור:** בדיקת זמינות על `/api/health` (למשל Cloudflare Health Checks או שירות uptime חינמי), ו-observability מופעל ב-Worker (לוגים).

## SEO (מצב נוכחי)

- staging לא נסרק: `robots.txt` חוסם הכל, ובכל העמודים יש `noindex`, כל עוד `PUBLIC_SITE_URL` לא מוגדר.
- כבר קיימים: נתוני Schema מסוג `HairSalon` בדף הבית, title ו-description לכל עמוד, ו-`/sitemap.xml` עם העמודים הציבוריים בלבד.
- בשער 3: הגדרת `PUBLIC_SITE_URL`, רישום ב-Search Console וב-Bing Webmaster, וקישור מ-Google Business Profile.

## מה יקרה ברגע העלייה לאוויר (טיוטה, תושלם לפני שער 3)

1. אישור הבעלים לעלויות ולדומיין.
2. `npx cf d1 create` ל-production, ואז מיגרציות ופריסה עם `--mode live` ו-`PUBLIC_SITE_URL`.
3. חיבור הדומיין ותעודת HTTPS (אוטומטית ב-Cloudflare).
4. בדיקת עשן: דף הבית נטען, הזמנת תור מקצה לקצה, HTTPS תקין ו-sitemap נגיש.
5. חזרה אחורה: חזרה לגרסה קודמת של ה-Worker. אם הדומיין נשבר, מנתקים אותו מה-Worker, ו-staging ממשיך לעבוד.
