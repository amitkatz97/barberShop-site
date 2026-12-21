declare namespace App {
  interface Locals {
    /** הסשן של הספר באזור הניהול. מוגדר ע"י src/middleware.ts רק בנתיבי /admin ו-/api/admin. */
    admin?: import("./lib/admin/auth").AdminSession | null;
  }
}
