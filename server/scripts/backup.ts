// Online backup of the SQLite database: a consistent copy taken with VACUUM INTO while the server keeps running.
//   npm run backup                 -> $DATA_DIR/backups/empire-wars-<time>.db, keeps the newest 14
//   fly ssh console -C "npm run backup --prefix /app/server"
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = process.env.DATA_DIR ?? ".";
const src = path.join(dir, "empire-wars.db");
if (!fs.existsSync(src)) throw new Error(`No database at ${src}`);
const outDir = path.join(dir, "backups");
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `empire-wars-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
const keep = Number(process.env.BACKUP_KEEP ?? 14);
const old = fs.readdirSync(outDir).filter((f) => f.startsWith("empire-wars-") && f.endsWith(".db")).sort().slice(0, -keep);
for (const f of old) fs.rmSync(path.join(outDir, f));
console.log(`Backup written: ${out} (${fs.statSync(out).size} bytes); removed ${old.length} old backup(s).`);
