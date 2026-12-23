# קובי טולדנו עיצוב שיער

בתחילת כל סשן, טען את ה-skill `team-lead` ופעל לפיו. אתה ראש הצוות.

הסוכנים וה-skills ב-.claude/ הם עותק מהריפו Agency-team. כדי לעדכן אותם, מסנכרנים משם.

## פרטי הפרויקט
- לקוח: קובי טולדנו עיצוב שיער – מספרה, הרב קוק 6, טבריה
- מטרת האתר: הזמנת תורים אונליין + דף נחיתה
- סטאק: Astro + Cloudflare (Pages/Workers + D1), אלא אם docs/decisions.md אומר אחרת
- מסמך דרישות (Claude Doc, לעריכה ואישור): https://claude.ai/artifact/XiRzT2EXPwuQtjcTsjUoRq
  אחרי האישור, הגרסה המאושרת נשמרת ב-docs/requirements.md

## קריאת קבצי PDF, Word, Excel ו-PowerPoint
- הפרויקט טוען את שרת ה-MCP ‏MarkItDown של Microsoft. ההגדרה ב-`.mcp.json`, והשרת רץ עם `uvx markitdown-mcp`. השרת מוסיף את הכלי `convert_to_markdown`, שמקבל כתובת `file://`, `http(s)://` או `data:` ומחזיר את התוכן כ-Markdown.
- **ראש הצוות:** כשלקוח שולח מסמך (PDF, ‏docx, ‏xlsx, ‏pptx), ממירים אותו עם הכלי הזה לפני שקוראים אותו.
- **סוכנים:** לרוב הסוכנים יש רשימת כלים סגורה, ולכן הם לא רואים את כלי ה-MCP.
  - **סוכן עם Bash** (מפתח, בודק, מעצב, DevOps): ממיר בעצמו מהטרמינל עם `uvx --from 'markitdown[all]' markitdown <קובץ>`.
  - **מאפיין (אין לו Bash):** ראש הצוות ממיר בשבילו את הקובץ ל-`docs/source/<שם>.md` ומעביר לו את הנתיב.
- **הפעלה ראשונה בסשן חדש:** ההורדה לוקחת כחצי דקה, כי יש כ-70 חבילות.
