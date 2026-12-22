# פריסה – קובי טולדנו עיצוב שיער

נכתב על ידי DevOps. עודכן: 2026-12-21 (staging באוויר).

אין כאן סודות. מפתחות API נשמרים רק כסודות בפלטפורמה של Cloudflare, ולא בקוד, בצ'אט או במסמכים.

## מצב נוכחי

| סביבה | מצב | כתובת |
|---|---|---|
| מקומית | עובדת (dev + preview + D1 מקומי) | http://localhost:4321 |
| staging | **באוויר.** נפרס מ-GitHub Actions (ריצה 50804121770, 2026-12-21). D1 מחובר | `https://kobi-toledano-site-staging.amitkatz97.workers.dev` |
| production | לא קיימת. רק אחרי שער 3 ובאישור הבעלים | תיקבע עם הדומיין |

## הסטאק בפועל (ומה השתנה מול "Pages")

- Astro 7.5 + `@astrojs/cloudflare` 15. TypeScript.
- **Cloudflare Workers עם Static Assets**, ולא Cloudflare Pages. בגרסה הנוכחית האדפטר של Astro פורס רק ל-Workers.
  לבעלים זה לא משנה כלום: אותו ספק, אותו מסלול חינמי, כתובת `workers.dev` זמנית במקום `pages.dev`.
- ההגדרות של Cloudflare נמצאות ב-`site/cloudflare.config.ts`, ולא ב-`wrangler.jsonc`. זה הפורמט החדש שהאדפטר דורש.
  הכלי לפריסה הוא ה-CLI החדש `cf` (חבילת npm `cf`), והוא מותקן כתלות פיתוח בפרויקט.
- מסד נתונים: D1. המזהים שלו נמצאים ב-`site/d1-databases.json` (הם לא סודיים). staging: מזהה אמיתי. production: מזהה מקומי זמני.
  הערה: D1 מקומי שמור לפי המזהה, ולכן אחרי שינוי המזהה צריך להריץ שוב `npm run db:migrate:local`.
- דפים ציבוריים נבנים מראש כקבצים סטטיים. בשרת רצים רק `/my/[code]`, `/admin/*`, `/api/health`, `/sitemap.xml` ורשימת השירותים בדף הבית (server island, `/_server-islands/ServicesLive`).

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
| `npm run db:seed:local` | נתוני דוגמה ל-D1 המקומי בלבד (שעות קבועות, תור מחר ב-10:00, חסימה בעוד 3 ימים) לבדיקה ידנית של /book. מחליף את השעות הקבועות המקומיות |
| `npm run db:migrate:staging` | מיגרציות D1 ב-staging (דורש התחברות) |
| `npm run deploy:staging` | בנייה ופריסה ל-staging (דורש התחברות) |
| `npm run placeholders` | מייצר מחדש את התמונות הזמניות. **אל תריצו אחרי שהגיעו תמונות אמיתיות**, כי הפקודה דורסת אותן |

בדיקת זמינות: `GET /api/health` מחזיר `{"ok":true,"env":"staging","db":"ok","schema":"ok"}`, או 503 כשיש תקלה.

## סביבות ומצבים (mode)

ב-`cloudflare.config.ts` נבחרת הסביבה לפי `--mode`:

- כל mode שאינו `live` (גם בלי `--mode` בכלל) פורס ל-**staging**: Worker בשם `kobi-toledano-site-staging` ו-DB בשם `kobi-toledano-db-staging`.
- רק `--mode live` פורס ל-**production**: `kobi-toledano-site` ו-`kobi-toledano-db`.
  כך פריסה שנעשתה בטעות לא נוגעת ב-production. לאוויר עולים רק אחרי שער 3 ובאישור מפורש של הבעלים.

## ניסיון פריסה 2026-12-13 (חסום)

חשבון Cloudflare של הבעלים, Account ID `941a786523e4d642ffa94fb3b04f37ad` (לא סודי). הטוקן לא נשמר בשום מקום אצלנו.

| בדיקה | תוצאה |
|---|---|
| `GET /user/tokens/verify` | 200, הטוקן פעיל |
| `GET /accounts/<id>/workers/scripts` | 200, רשימה ריקה (אין עדיין Workers בחשבון) |
| `GET /accounts/<id>/d1/database` | **401 `[10000] Authentication error`** |
| `npx cf d1 create --name kobi-toledano-db-staging` | **401 `[10000] Authentication error`** (POST `/accounts/<id>/d1/database`) |
| `GET /accounts/<id>/workers/subdomain` (האם יש תת-דומיין workers.dev) | **401 `[10000] Authentication error`**, לכן לא ידוע אם תת-הדומיין רשום |
| `npx cf deploy --mode staging --dry-run` | עובר: הבנייה תקינה, 27 קבצים, 475 KiB (130.87 KiB ב-gzip), bindings: DB, ASSETS, APP_ENV, NOTIFY_MODE |

המשמעות: לטוקן יש גישה ל-Workers Scripts אבל **אין לו בפועל הרשאת D1 על החשבון הזה**. בלי מסד נתונים אין טעם לפרוס, כי ה-Worker מוגדר עם D1 ו-`/api/health` בודק אותו. לא נוצר שום משאב בחשבון.

### סבב 2 (אחרי שהבעלים תיקן את הרשאת D1)

| פעולה | תוצאה |
|---|---|
| `npx cf d1 create --name kobi-toledano-db-staging` | **הצליח.** מסד `kobi-toledano-db-staging`, מזהה `7eadc477-ee82-4d86-aaf8-24f3c57d24d1`, אזור ENAM, נוצר 2026-12-13T12:31:47Z. המזהה עודכן ב-`site/d1-databases.json` |
| `npm run db:migrate:staging` | **הצליח.** `0001_initial_schema.sql` ✅, `0002_seed_services.sql` ✅ |
| `npm run deploy:staging` | הבנייה עברה. **הפריסה נכשלה** כבר בקריאה הראשונה ל-API, לפני שהועלה קוד |

השגיאה בפריסה:

```
┌ APIError
│ [error] No access to the specified resource.
│ 403 Forbidden
└
→ Check your API token permissions
```

הקריאה שנכשלה: `GET /accounts/<id>/workers/scripts/kobi-toledano-site-staging/deployments` מחזירה 403. גם `GET .../workers/scripts/kobi-toledano-site-staging` וגם `.../settings` מחזירות 403 עם אותה הודעה. לעומת זאת `GET .../workers/scripts` (הרשימה) מחזירה 200. כלומר הטוקן יכול לראות את רשימת ה-Workers, אבל לא לגשת ל-Worker מסוים או לפרוס אותו. ייתכן שזו בעיה בהרשאת Workers Scripts, או שהגישה מוגבלת למשאבים מסוימים. בנוסף `GET .../workers/subdomain` עדיין מחזיר 401, ולכן עדיין לא ידוע אם תת-הדומיין של workers.dev רשום.

**מה הבעלים צריך לעשות בדשבורד:**
1. My Profile > API Tokens > Edit על הטוקן. לוודא שיש שורה `Account` | `Workers Scripts` | `Edit` (לא Read), ושתחת Account Resources נבחר `Include` את החשבון הזה. לשמור.
2. Workers & Pages > Overview: אם מופיע מסך "Set up your workers.dev subdomain", לבחור שם ולאשר (חינם).
3. להודיע לנו, ואז מריצים `npm run deploy:staging` (המסד כבר מוכן).

### סבב 3 (Workers Scripts:Edit תוקן, תת-דומיין workers.dev: `amitkatz97`)

הכתובת הצפויה: `https://kobi-toledano-site-staging.amitkatz97.workers.dev`. **עדיין לא נפרס.**

`npm run deploy:staging`: הבנייה עוברת, ואלה הקריאות ל-API:

| קריאה | סטטוס |
|---|---|
| `GET .../workers/scripts/kobi-toledano-site-staging/deployments` | 200 |
| `GET .../workers/services/kobi-toledano-site-staging` | 200 |
| `GET .../workers/scripts/kobi-toledano-site-staging/secrets` | 404 (תקין, אין סודות) |
| `POST .../workers/scripts/kobi-toledano-site-staging/assets-upload-session` | 200 |
| `POST .../workers/assets/upload?base64=true` | **401 Unauthorized**, בכל 16 הניסיונות |

```
x  Received a malformed response from the API
┌ APIError
│ [error] Unauthorized
│ POST /accounts/<id>/workers/assets/upload?base64=true -> 401 Unauthorized
│ Cloudflare Ray ID: a69526ebde076089-ORD
```

**הסיבה:** לפי https://developers.cloudflare.com/workers/static-assets/direct-upload/ , העלאת הקבצים הסטטיים (`/workers/assets/upload`) לא מאומתת עם ה-API Token. היא מאומתת עם JWT זמני, שמתקבל מ-`assets-upload-session` ונשלח בכותרת `Authorization: Bearer <JWT>`. הפרוקסי של סשן הסוכן דורס את הכותרת `Authorization` בכל בקשה ל-api.cloudflare.com ושם בה את ה-API Token, ולכן ה-JWT לא מגיע ל-Cloudflare. זו לא בעיית הרשאות בחשבון ולא בעיה בקוד. במחשב רגיל (`cf auth login` או CI עם טוקן כסוד) זה לא יקרה.

**מה צריך כדי להמשיך (בסביבת הסוכן):**
1. שהפרוקסי יזריק את הטוקן רק כשהכותרת `Authorization` היא `Bearer proxy-injected` (או כשאין כותרת), ולא ידרוס JWT. לחלופין, להחריג את הנתיב `/client/v4/accounts/*/workers/assets/upload`.
2. לאפשר ברשת של הסשן את `*.workers.dev` (לפחות `kobi-toledano-site-staging.amitkatz97.workers.dev`). כרגע ה-host חסום (403 בפרוקסי), ולכן גם אחרי פריסה אי אפשר יהיה לבדוק ולצלם את האתר החי.
אפשרות אחרת: הבעלים או ראש הצוות מריצים `npm run deploy:staging` ממחשב רגיל אחרי `npx cf auth login`.

**הערה טכנית לסשנים של סוכנים:** ה-CLI `cf` משתמש בעותק פנימי של undici ולא מכבד `HTTPS_PROXY` (גם לא עם `NODE_USE_ENV_PROXY=1`), ולכן בסביבה עם פרוקסי הוא נכשל ב-`fetch failed` (ENOTFOUND). פתרון: קובץ preload שמגדיר `setGlobalDispatcher(new EnvHttpProxyAgent())` מחבילת `undici` שב-node_modules, ומעבירים אותו ב-`NODE_OPTIONS=--require <קובץ>`. במחשב רגיל בלי פרוקסי אין צורך בזה.

## פריסה ראשונה ל-staging (אחרי תיקון ההרשאה)

```bash
cd site
npx cf auth login                     # או משתנה סביבה CLOUDFLARE_API_TOKEN (טוקן עם הרשאות Workers + D1 בלבד)
npx cf d1 create --name kobi-toledano-db-staging   # הפלט מחזיר ID
# מעדכנים את staging.id ב-site/d1-databases.json ל-ID שהתקבל (לא סוד) ועושים commit
npm run db:migrate:staging            # יוצר טבלאות ומכניס 4 סוגי תספורת
npm run deploy:staging                # = cf deploy --mode staging
curl https://<כתובת workers.dev>/api/health
```

אחרי ההכנה הזו, כל פריסה הבאה היא פקודה אחת: `npm run deploy:staging`.
(בלי login: `CLOUDFLARE_API_TOKEN` ו-`CLOUDFLARE_ACCOUNT_ID` כמשתני סביבה. `--name` אומת מול `npx cf d1 create --help`, גרסת cf 1.1.0.)

## פריסת staging דרך GitHub Actions

מסשן הסוכן אי אפשר לפרוס: הפרוקסי דורס את ה-JWT של העלאת הקבצים (ראו סבב 3), ואת הפרוקסי אי אפשר לשנות. לכן staging נפרס מ-GitHub Actions.

- **הקובץ:** `.github/workflows/deploy-staging.yml`.
- **מתי רץ:** ידנית (Actions > Deploy staging > Run workflow), ובכל push לענפים `main` או `claude/quirky-ramanujan-6qscb9` שמשנה קבצים ב-`site/**` או את קובץ ה-workflow עצמו.
- **מה הוא מריץ:** checkout, Node 22 (כנדרש ב-`engines` של `site/package.json`), `npm ci`, `npm test` (build ו-vitest), ואז `npm run deploy:staging`. הפריסה תמיד ל-staging. production לא נפרס מכאן.
- **פרטי החשבון:** `CLOUDFLARE_ACCOUNT_ID` כתוב בקובץ, כי הוא לא סודי. `CLOUDFLARE_API_TOKEN` נלקח מסוד של הריפו. ה-CLI `cf` קורא את שני המשתנים מהסביבה ורץ בלי אינטראקציה (נבדק בקוד של cf 1.1.0).
- **בטיחות:** `concurrency: deploy-staging` מונע שתי פריסות במקביל. ההרשאות של ה-workflow הן `contents: read` בלבד.
- **מיגרציות D1 לא רצות ב-CI** בשלב הזה, כי המסד של staging כבר מעודכן. כשנוספת מיגרציה מריצים `npm run db:migrate:staging` ידנית, לפני הפריסה ובאופן תואם לאחור.

**צעד חד-פעמי לבעלים:** ב-GitHub, בריפו: Settings > Secrets and variables > Actions > New repository secret. השם הוא `CLOUDFLARE_API_TOKEN`, והערך הוא טוקן Cloudflare עם אותן הרשאות של הטוקן הנוכחי (Workers Scripts:Edit, D1:Edit, וקריאת חשבון כפי שכבר הוגדר). את הטוקן מדביקים ישירות ב-GitHub, לא בצ'אט ולא במסמכים. אחר כך מריצים את ה-workflow ידנית או עושים push.

**בדיקה אחרי פריסה:** הכתובת `https://kobi-toledano-site-staging.amitkatz97.workers.dev` מותרת עכשיו ברשת של סשן הסוכן. אחרי כל פריסה בודקים מהסשן: דף הבית, `/api/health`, robots.txt ו-noindex, ומצלמים מסך.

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
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | סוד (שניהם מוצהרים כסוד) | F6 | Web Push לספר. מייצרים בעצמנו, בחינם (`scripts/vapid-keys.mjs`) |
| `VAPID_SUBJECT` | טקסט (ב-config) | F6 | staging: כתובת ה-workers.dev. production: הדומיין, בשער 3 (עד אז אין push ב-production) |
| `NOTIFY_EMAIL` | טקסט/סוד | שער 3 | כתובת המייל של הספר לגיבוי ההתראות. עוד לא מוצהר; כרגע המייל הוא mock |
| `ADMIN_PASSWORD_HASH` | סוד | F8 | גיבוב PBKDF2 של סיסמת הספר (לא הסיסמה עצמה). ראו "התחברות אדמין" למטה |
| `ADMIN_SESSION_SECRET` | סוד | F8 | מחרוזת אקראית, 32 תווים לפחות. מפתח HMAC לסשנים ולגיבוב IP בהגבלת הקצב |
| `HASH_SECRET` | סוד | F10 | pepper לגיבוב קודים, מזהי מכשיר ו-IP |
| `OPS_EMAIL` | טקסט | F10 | כתובת התפעול של הסוכנות |

את הסודות מגדירים בפלטפורמה (`cf` או הדשבורד), ומצהירים עליהם ב-`cloudflare.config.ts` עם `bindings.secret()` רק כשמחברים את השירות. לפיתוח מקומי שמים אותם ב-`site/.dev.vars`, שלא נכנס ל-git.

**סודות שמוגדרים ב-staging (נבדק ב-22.12.2026 ב-API של Cloudflare, לפי השמות בלבד):** `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`, `HASH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. ב-production עוד לא הוגדר אף סוד. ראש הצוות הגדיר את שלושת האחרונים מקבצים זמניים, ומחק את הקבצים אחרי ההגדרה. הסיכום לבעלים נמצא ב-`docs/config-summary.md`.

## התחברות אדמין (F8)

- **מיגרציה:** `0003_admin_sessions.sql` (טבלת `admin_sessions` + אינדקס ייחודי על שם סוג תספורת). תואמת לאחור. CI לא מריץ מיגרציות: להריץ `npm run db:migrate:staging` **לפני** הפריסה.
- **מיגרציה:** `0004_appointments_active_start.sql` (F4: אינדקס ייחודי חלקי על `starts_at` לתורים פעילים – רשת ביטחון נגד תור כפול). תואמת לאחור. רצה ב-staging ב-21.12.2026.
- **סודות** (מוצהרים ב-`cloudflare.config.ts` עם `bindings.secret()`; את הערכים מגדירים בפלטפורמה בלבד, לכל סביבה בנפרד):
  - `ADMIN_PASSWORD_HASH` – מייצרים מקומית: `node scripts/admin-password-hash.mjs` (מבקש סיסמה בלי להציג אותה), או `node scripts/admin-password-hash.mjs --generate` (מייצר סיסמה חזקה + גיבוב). את הסיסמה מוסרים לספר בערוץ מאובטח, לא בצ'אט ולא במסמכים.
  - `ADMIN_SESSION_SECRET` – מחרוזת אקראית (למשל `openssl rand -base64 48`). החלפה שלו מנתקת את כל הסשנים הפתוחים.
- **בלי הסודות:** טופס הכניסה מחזיר 503 ("הכניסה לניהול עוד לא הוגדרה"), ושאר האתר עובד כרגיל. יש לוודא ש-`cf deploy` לא נכשל כשסוד מוצהר עוד לא הוגדר – אם כן, להגדיר את הסודות לפני הפריסה.
- **פיתוח מקומי:** `cp .dev.vars.example .dev.vars` (ערכים מזויפים; סיסמת הפיתוח: `dev-admin-password`).
- **מומלץ עכשיו, חובה לפני שער 3:** להגדיר משתנה בנייה `ASTRO_KEY` (`npx astro create-key`) כסוד ב-CI. בלעדיו Astro מייצר מפתח חדש בכל בנייה לרשימת השירותים בדף הבית (server island), ודף בית שנשמר במטמון הדפדפן מגרסה קודמת יציג רק את הקישור לקביעת תור במקום הרשימה, עד רענון.

## התראות לספר – Web Push (F6)

- **מיגרציה:** `0005_push_subscription_meta.sql` – מוסיפה לטבלה הקיימת `push_subscriptions` את העמודות `label` (שם המכשיר, למשל "אייפון · Safari") ו-`last_success_at`. רק `ADD COLUMN`, תואמת לאחור. להריץ `npm run db:migrate:staging` **לפני** הפריסה.
- **יצירת מפתחות VAPID** (פעם אחת לכל סביבה, מקומית, מחוץ לריפו):
  ```
  cd site
  node scripts/vapid-keys.mjs ~/secure/vapid-staging.key
  ```
  הסקריפט מדפיס את `VAPID_PUBLIC_KEY` (לא סוד) וכותב את המפתח הפרטי **רק** לקובץ שבחרתם (הרשאות 600). הוא מסרב לנתיב בתוך ריפו git ולא דורס קובץ קיים. אחרי שמגדירים את הסודות – מוחקים את הקובץ. לא שולחים את המפתח הפרטי בצ'אט ולא שומרים במסמכים.
- **סודות ב-Worker** (לכל סביבה בנפרד, ערכים שונים): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. `VAPID_SUBJECT` מוגדר ב-`cloudflare.config.ts` כטקסט (כתובת האתר; שירותי ה-push משתמשים בה כדי לפנות למפעיל). ל-production הוא יוגדר בשער 3 עם הדומיין הסופי.
- **בלי המפתחות:** אין push. במסך "התראות" מופיע "ההתראות עוד לא הוגדרו בשרת", וכל התראה הולכת למייל הגיבוי (שכרגע mock ונרשם רק ב-`notification_outbox`).
- **החלפת מפתחות:** כל המכשירים הרשומים מפסיקים לקבל התראות (השרת מקבל 401/403 ונרשמת שגיאה). הספר צריך ללחוץ שוב "הפעל התראות" בכל מכשיר.
- **מייל גיבוי:** נשלח כשאין מכשיר רשום, או כשה-push נכשל לכל המכשירים (אחרי ניסיון חוזר אחד). ספק המייל נבחר בשער 3; עד אז `EmailProvider` הוא mock (בלי פרטים אישיים בלוג). `NOTIFY_EMAIL` לא מוגדר – נרשמת שורה `failed` עם `NOTIFY_EMAIL not set` ב-outbox.
- **רשת:** ה-Worker שולח בקשות יוצאות רק לשירותי ה-push המוכרים (Google FCM, ‏`web.push.apple.com`, Mozilla, Microsoft). endpoint אחר נדחה ברישום (הגנת SSRF). הפניות (3xx) לא נעקבות ונחשבות כישלון.
- **זמנים (waitUntil נחתך אחרי ~30 שניות):** כל בקשת push מוגבלת ל-8 שניות. כל ה-push (כולל ניסיון חוזר אחד, כל המכשירים במקביל) מוגבל ל-14 שניות, ומייל הגיבוי ל-8 שניות. במקרה הגרוע: ~22 שניות. ספק מייל אמיתי (שער 3) חייב לעבוד בתוך המגבלה הזו.
- **לוגים:** הספקים המדומים כותבים ללוג רק ערוץ, נמען מוסתר, סטטוס ומספר שורה ב-outbox. התוכן (שם, טלפון) נמצא רק ב-`notification_outbox`, ונמחק אחרי 24 שעות.
- **קבצים סטטיים חדשים:** `/admin-sw.js` (service worker, נרשם עם scope `/admin`), `/admin.webmanifest`, `/icons/*`. הם מחוץ ל-`/admin/` בכוונה – כל מה שתחת `/admin` עובר בשרת דרך בדיקת הסשן.

## עלויות צפויות (לאישור בשער 3)

אומת מול developers.cloudflare.com ב-2026-12-13. מחירי Cloudflare בדולרים.

| שירות | מה הוא נותן | עלות | מקור |
|---|---|---|---|
| Cloudflare Workers Free | אחסון ושרת. בקשות לקבצים סטטיים: חינם וללא הגבלה. בקשות לקוד (דפים דינמיים, API): 100,000 ביום, 10ms CPU לבקשה | 0 | https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare D1 Free | מסד נתונים. 5 מיליון שורות נקראות ביום, 100,000 שורות נכתבות ביום, 5GB אחסון כולל (עד 500MB למסד), עד 10 מסדים, שחזור נקודתי (Time Travel) 7 ימים, 50 שאילתות לבקשה | 0 | https://developers.cloudflare.com/d1/platform/pricing/ , https://developers.cloudflare.com/d1/platform/limits/ |
| Workers Paid (רק אם נחרוג) | 10 מיליון בקשות בחודש (+0.30$ למיליון), 30 מיליון ms CPU (+0.02$ למיליון), D1: 25 מיליארד קריאות ו-50 מיליון כתיבות בחודש, 5GB (+0.75$ ל-GB), Time Travel 30 יום | מינימום 5$ לחודש לחשבון | אותם קישורים |
| דומיין `.co.il` | כתובת האתר | בערך 50–100 ₪ לשנה, תלוי ברשם (**לא אומת**) | ראו הערה על Cloudflare Registrar למטה |
| ספק SMS | קוד אימות ואישור תור | לפי הודעה. ייבדק ויוצג לאישור | שער 3 |
| שירות מייל | גיבוי ההתראות לספר | צפוי חינם במסלול בסיסי. ייבדק | F6 |

מגבלות חינם יומיות מתאפסות ב-00:00 UTC. בחריגה במסלול החינמי, הבקשות נכשלות (לא מחויבים).

**Cloudflare Registrar ו-`.co.il`:** הדף https://developers.cloudflare.com/registrar/top-level-domains/ לא מפרט את הסיומות, ומפנה לרשימה המלאה ב-https://www.cloudflare.com/tld-policies/ , שחסומה מסביבת העבודה שלנו. לכן **לא אומת** אם `.co.il` נתמך. לבדוק בשער 3 (בדף הזה, או בחיפוש דומיין בדשבורד). אם לא נתמך, רושמים אצל רשם ישראלי מוסמך ומפנים את ה-DNS ל-Cloudflare.

לאתר בגודל הזה המסלול החינמי של Cloudflare צפוי להספיק.

## מה צריך מהבעלים כדי לפרוס ל-staging

1. **חשבון Cloudflare בשם הלקוח** (עדיף). פותחים בחינם ב-dash.cloudflare.com עם מייל של העסק, ומוסיפים את הסוכנות כחבר בחשבון (Members). אפשרות אחרת היא חשבון של הסוכנות, ואז מעבירים בעלות לפני העלייה לאוויר.
2. מהחשבון: **API Token** עם הרשאות Workers Scripts:Edit ו-D1:Edit בלבד. את הטוקן לא שולחים בצ'אט. הוא נכנס ישירות כסוד ב-CI, או ש-devops מתחבר עם `cf auth login`.
3. אין עלות במסלול החינמי.

**סטטוס 2026-12-13:** הרשאת D1 תוקנה, והמסד נוצר. הפריסה של ה-Worker נכשלת ב-403. ראו "ניסיון פריסה 2026-12-13", סבב 2.

## גיבוי וניטור (מתוכנן)

- **גיבוי:** D1 Time Travel מאפשר שחזור לכל נקודה ב-7 הימים האחרונים במסלול החינמי (30 יום ב-Paid; אומת, ראו d1/platform/limits). בנוסף, לפני העלייה לאוויר: ייצוא יומי (`d1 export`) מ-cron או מ-GitHub Action לאחסון נפרד, ובדיקת שחזור אחת.
- **ניטור:** בדיקת זמינות על `/api/health` (למשל Cloudflare Health Checks או שירות uptime חינמי), ו-observability מופעל ב-Worker (לוגים).

## ניקוי יומי (Cron Trigger)

מדיניות הפרטיות (/privacy) מתחייבת שהמידע הזמני יימחק גם כשאין פעילות באתר. לכן ל-Worker יש Cron Trigger יומי (חינמי, גם במסלול Free):

- **תדירות:** כל שעה בדקה 17 (כדי שמחיקה "אחרי 24 שעות" תתקיים בפועל תוך שעה לכל היותר).
- **הגדרה:** ב-`site/cloudflare.config.ts`: `entrypoint: "./src/worker.ts"` ו-`triggers.scheduled({ schedule: "17 * * * *" })`. הקובץ `src/worker.ts` מעביר את `fetch` של Astro כמו שהוא, ומוסיף `scheduled` שמריץ את `runDailyPurge` (`src/lib/purge.ts`).
- **שעה:** Cron רץ ב-UTC. ‏01:17 UTC הוא 03:17 שעון ישראל בחורף ו-04:17 בקיץ. בשני המקרים זו שעה שקטה.
- **מה נמחק (פקודה אחת ב-batch):**
  - `verification_codes`, `rate_limits` ו-`notification_outbox` בני יותר מ-24 שעות.
  - מכשירים (`devices`) שלא היו בשימוש 30 יום, יחד עם `device_appointments` שלהם.
  - `admin_sessions` שפג תוקפם.
  - התורים עצמם לא נמחקים.
- **לוג:** שורה אחת עם מספרים בלבד, בלי פרטים אישיים, למשל `cron purge (17 * * * *): {"verificationCodes":0,...}`.
- **הניקוי בזמן פעילות נשאר** (אחרי קביעת תור ושליחת או אימות קוד). ה-Cron רק מבטיח שהניקוי יקרה גם בלי פעילות.

**אימות ב-staging אחרי פריסה:**
1. Dashboard → Workers & Pages → `kobi-toledano-site-staging` → Settings → Trigger Events. אמורה להופיע Cron Trigger אחת: `17 * * * *`. אם היא חסרה, `cf workers triggers deploy` מחיל את ה-triggers מההגדרה.
2. באותו מסך אפשר לראות את הריצות האחרונות (Past Cron Events). אחרי 01:17 UTC הראשון אמורה להופיע ריצה בסטטוס Success.
3. בלשונית Logs/Observability של ה-Worker: חפשו `cron purge` ובדקו שיש שורה עם מספרים, ושאין `cron purge failed`.
4. אימות ישיר (אופציונלי): מכניסים ל-D1 של staging שורת `rate_limits` עם `window_start` ישן (למשל `2020-01-01T00:00:00Z`), ומוודאים שאחרי הריצה הבאה היא נמחקה.

**בדיקה מקומית:**
- `npm test` מריץ את `tests/purge.test.ts` (לוגיקת הניקוי וה-handler).
- `tests/build.test.ts` בודק שה-Worker שנבנה כולל את ה-trigger ואת `scheduled`.

## כותרות אבטחה ומטמון

- **מקור אחד:** `site/src/lib/security-headers.ts`.
  - תשובות מה-Worker (עמודים בשרת, API) מקבלות את הכותרות ב-`src/middleware.ts`. כותרת שהעמוד הגדיר בעצמו נשארת, למשל `Referrer-Policy: same-origin` ב-/my ו-`no-referrer` ב-/book/done.
  - קבצים סטטיים (עמודים שנבנו מראש, CSS, תמונות, פונטים) מוגשים ב-Workers Static Assets בלי לעבור ב-Worker. לכן הכותרות שלהם נכתבות בבנייה לקובץ `_headers` דרך integration ב-`astro.config.mjs`.
- **הכותרות:**
  - `X-Content-Type-Options: nosniff`
  - `Content-Security-Policy: frame-ancestors 'none'` ו-`X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin` (ברירת מחדל)
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), browsing-topics=()`
- **HSTS** (`max-age=31536000`, בלי includeSubDomains ובלי preload) נשלח רק כשהבנייה רצה עם `PUBLIC_SITE_URL`, כלומר עם דומיין קבוע. על workers.dev הוא לא נשלח.
- **עדיין אין CSP מלא לסקריפטים.** באתר יש סקריפטים inline (islands, טופס ההזמנה, כפתורי היומן). מעבר ל-CSP עם hash או nonce הוא משימה נפרדת.
- **מטמון:**
  - `/_astro/*` (שמות מגובבים): `public, max-age=31536000, immutable`. את הכלל הזה ה-adapter מוסיף בעצמו.
  - `/fonts/*`: שנה, immutable. השמות קבועים, ולכן מחליפים פונט רק עם שם קובץ חדש.
  - `/images/*`: `public, max-age=86400, must-revalidate`. השמות לא מגובבים.
  - HTML סטטי: ברירת המחדל של Cloudflare (`max-age=0, must-revalidate`).
  - עמודים אישיים ועמודי ניהול: `private, no-store`.
- **בדיקה:** `curl -sI <url>/` מול `/images/og.jpg`, `/fonts/...` ו-`/book`.

## SEO (מצב נוכחי)

- staging לא נסרק: `robots.txt` חוסם הכל, ובכל העמודים יש `noindex`, כל עוד `PUBLIC_SITE_URL` לא מוגדר.
- כבר קיימים: נתוני Schema מסוג `HairSalon` בדף הבית, title ו-description לכל עמוד, ו-`/sitemap.xml` עם העמודים הציבוריים בלבד.
- בשער 3: הגדרת `PUBLIC_SITE_URL`, רישום ב-Search Console וב-Bing Webmaster, וקישור מ-Google Business Profile.

## מה יקרה ברגע העלייה לאוויר (טיוטה, תושלם לפני שער 3)

1. אישור הבעלים לעלויות ולדומיין.
1. `ASTRO_KEY` מוגדר כסוד בנייה ב-CI (חובה; ראו "התחברות אדמין").
2. `npx cf d1 create` ל-production, ואז מיגרציות ופריסה עם `--mode live` ו-`PUBLIC_SITE_URL`.
3. חיבור הדומיין ותעודת HTTPS (אוטומטית ב-Cloudflare).
4. בדיקת עשן: דף הבית נטען, הזמנת תור מקצה לקצה, HTTPS תקין ו-sitemap נגיש.
5. חזרה אחורה: חזרה לגרסה קודמת של ה-Worker. אם הדומיין נשבר, מנתקים אותו מה-Worker, ו-staging ממשיך לעבוד.

### בדיקת staging חי (2026-12-21)
| בדיקה | תוצאה |
|---|---|
| `/` | 200, `meta robots: noindex, nofollow` |
| `/book/`, `/my/`, `/accessibility/`, `/privacy/` | 200 (בלי `/` בסוף: הפניה 307 ל-`/` בסוף) |
| `/admin` | 200, גם כותרת `X-Robots-Tag: noindex` |
| `/api/health` | `{"ok":true,"env":"staging","db":"ok","schema":"ok"}` |
| `/robots.txt` | `Disallow: /` |
| דף לא קיים | 404 עם noindex |

הערה לעתיד: כותרת `X-Robots-Tag` מוחזרת רק מ-routes של השרת, לא מדפים סטטיים. ב-staging זה מכוסה ע"י robots.txt + meta. צילומי מסך: `docs/screenshots/staging-home-{mobile,desktop}.png`.

### סודות staging לאדמין (2026-12-21)
הוגדרו ב-Worker `kobi-toledano-site-staging` דרך ה-API של Cloudflare: `ADMIN_PASSWORD_HASH` (PBKDF2, 30k איטרציות), `ADMIN_SESSION_SECRET` (48 בתים אקראיים). הסיסמה נוצרה אקראית ונמסרה לבעלים בקובץ; היא לא נשמרה בריפו או בסשן. ל-production ייווצרו ערכים חדשים בשער 3.

## נתוני הדגמה ב-staging (22.12.2026)

לבקשת הבעלים נוספו ל-D1 של staging תורים פיקטיביים (13.12.2026–5.1.2027), כדי שהאתר והיומן ייראו כמו אתר פעיל. שמות בדויים, וטלפונים בטווח פיקטיבי `+97250000xxxx` (לא נשלחו אליהם SMS או התראות – הוכנסו ישירות למסד). שני התורים שהבעלים קבע בעצמו לא נגעו.

הסרה (לפני release-test או בכל זמן):

```sql
DELETE FROM appointments WHERE customer_phone LIKE '+97250000%';
```

ב-production לא מכניסים נתוני הדגמה.
