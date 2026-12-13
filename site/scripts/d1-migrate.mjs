// מריץ מיגרציות D1 לפי d1-databases.json.
// שימוש: node scripts/d1-migrate.mjs <staging|production> [--local]
// בלי --local זה רץ מול Cloudflare ודורש התחברות (cf auth login או CLOUDFLARE_API_TOKEN).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dbs = JSON.parse(readFileSync(join(root, "d1-databases.json"), "utf-8"));
const [target, ...rest] = process.argv.slice(2);
if (!target || !dbs[target]) {
  console.error("usage: node scripts/d1-migrate.mjs <staging|production> [--local]");
  process.exit(1);
}
const local = rest.includes("--local");
const { id } = dbs[target];
if (!local && id.startsWith("00000000-")) {
  console.error(`d1-databases.json still has the local placeholder ID for "${target}". Create the database first (see docs/deployment.md).`);
  process.exit(1);
}
const args = ["cf", "d1", "migrations", "apply", id, "--dir", "migrations", ...rest];
const r = spawnSync("npx", args, { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
