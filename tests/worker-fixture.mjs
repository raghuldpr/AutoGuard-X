import { readFile, readdir } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { makeSeedSql } from '../scripts/seed-sql.mjs';

export async function seededLocalDatabase() {
  const platform = await getPlatformProxy({ persist: false });
  const db = platform.env.DB;
  async function execute(sql) {
    const statements = sql.split(/;\s*(?=\n|$)/).map((value) => value.trim()).filter(Boolean);
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
  try {
    const directory = new URL('../migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
      await execute(await readFile(new URL(file, directory), 'utf8'));
    }
    await execute(makeSeedSql());
    return platform;
  } catch (error) {
    await platform.dispose();
    throw error;
  }
}
