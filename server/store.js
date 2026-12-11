import { DatabaseSync } from 'node:sqlite';

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY,
      subject TEXT NOT NULL UNIQUE,
      nick TEXT,
      nick_key TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      player INTEGER NOT NULL REFERENCES players(id),
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_flows (
      state TEXT PRIMARY KEY,
      browser TEXT NOT NULL,
      verifier TEXT NOT NULL,
      invite TEXT,
      expires INTEGER NOT NULL
    );
    COMMIT;
  `);
  return db;
}
