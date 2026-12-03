import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS applications (
        id INTEGER PRIMARY KEY,
        age INTEGER NOT NULL CHECK (age BETWEEN 4 AND 12),
        area TEXT NOT NULL CHECK (length(trim(area)) > 0),
        convenient_time TEXT NOT NULL CHECK (length(trim(convenient_time)) > 0),
        contact_method TEXT NOT NULL CHECK (contact_method IN ('email', 'phone', 'telegram')),
        contact TEXT NOT NULL CHECK (length(trim(contact)) > 0)
      ) STRICT;
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function saveApplication(db, application) {
  const result = db.prepare(`
    INSERT INTO applications (age, area, convenient_time, contact_method, contact)
    VALUES (?, ?, ?, ?, ?)
  `).run(application.age, application.area, application.convenientTime,
    application.contactMethod, application.contact);
  return Number(result.lastInsertRowid);
}
