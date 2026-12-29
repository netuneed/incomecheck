import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export interface BackupOptions {
  dbPath?: string;
  backupDir?: string;
  keep?: number;
}

export interface BackupResult {
  archivePath: string;
  bytes: number;
  prunedFiles: string[];
}

function formatStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export async function runDatabaseBackup(options: BackupOptions = {}): Promise<BackupResult> {
  const dbPath = path.resolve(
    options.dbPath ?? process.env.INCOMECHECK_DB_PATH ?? path.resolve(process.cwd(), 'data', 'incomecheck.db')
  );

  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file does not exist: ${dbPath}`);
  }

  const backupDir = path.resolve(
    options.backupDir ?? process.env.INCOMECHECK_BACKUP_DIR ?? path.join(path.dirname(dbPath), 'backups')
  );
  const keep = Math.max(1, options.keep ?? Number(process.env.INCOMECHECK_BACKUP_KEEP ?? '7'));

  fs.mkdirSync(backupDir, { recursive: true });

  const suffix = `${formatStamp(new Date())}-${crypto.randomBytes(3).toString('hex')}`;
  const tempSnapshotPath = path.join(backupDir, `.tmp-${suffix}.sqlite`);
  const archivePath = path.join(backupDir, `incomecheck-${suffix}.sqlite.gz`);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    const escapedPath = tempSnapshotPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedPath}';`);
  } finally {
    db.close();
  }

  try {
    await pipeline(
      fs.createReadStream(tempSnapshotPath),
      createGzip({ level: 9 }),
      fs.createWriteStream(archivePath)
    );
  } finally {
    if (fs.existsSync(tempSnapshotPath)) {
      fs.rmSync(tempSnapshotPath, { force: true });
    }
  }

  const stats = fs.statSync(archivePath);
  const entries = fs
    .readdirSync(backupDir)
    .filter((name) => name.startsWith('incomecheck-') && name.endsWith('.sqlite.gz'))
    .map((name) => {
      const fullPath = path.join(backupDir, name);
      return { name, fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  const prunedFiles: string[] = [];
  for (const stale of entries.slice(keep)) {
    fs.rmSync(stale.fullPath, { force: true });
    prunedFiles.push(stale.fullPath);
  }

  return {
    archivePath,
    bytes: stats.size,
    prunedFiles
  };
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runDatabaseBackup()
    .then((result) => {
      console.log(
        JSON.stringify(
          {
            ok: true,
            archivePath: result.archivePath,
            bytes: result.bytes,
            prunedCount: result.prunedFiles.length
          },
          null,
          2
        )
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
