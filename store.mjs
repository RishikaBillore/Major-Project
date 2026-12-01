import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const initial = {
  next: 1, users: [], teams: [], projects: [], sprints: [], epics: [], tickets: [], approvals: [],
  invites: [], events: [], proposals: [], ledger: [], audit: [], notifications: [], alerts: [], github: null
};
export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  mkdirSync(join(directory, 'attachments'), { recursive: true, mode: 0o700 });
  const path = join(directory, 'keys.json');
  try {
    writeFileSync(path, JSON.stringify(Object.fromEntries(['jwt', 'github', 'vote'].map(k => [k, randomBytes(32).toString('hex')]))), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const keys = Object.fromEntries(Object.entries(JSON.parse(readFileSync(path))).map(([k, v]) => [k, Buffer.from(v, 'hex')]));
  const db = new DatabaseSync(join(directory, 'workspace.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, ?)').run(JSON.stringify(initial));
  const read = db.prepare('SELECT document FROM workspace WHERE id=1');
  const write = db.prepare('UPDATE workspace SET document=? WHERE id=1');
  const get = () => JSON.parse(read.get().document);
  function update(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state = get();
      const result = action(state);
      write.run(JSON.stringify(state));
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { directory, keys, get, update, close: () => db.close() };
}
