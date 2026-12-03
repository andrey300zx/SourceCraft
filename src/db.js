import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    // Анонимные записи V1 нельзя автоматически привязать к чужому аккаунту.
    const columns = db.prepare('PRAGMA table_info(applications)').all();
    if (columns.length && !columns.some(column => column.name === 'owner_id')) {
      throw new Error('Обнаружена база V1 без владельцев. Она сохранена без изменений. Укажите DATABASE_PATH=data/applications-v2.db.');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Сначала Better Auth создаёт таблицу user, затем создаём таблицу продукта.
export function initializeApplications(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
      age INTEGER NOT NULL CHECK (age BETWEEN 4 AND 12),
      area TEXT NOT NULL CHECK (length(trim(area)) > 0),
      convenient_time TEXT NOT NULL CHECK (length(trim(convenient_time)) > 0),
      contact_method TEXT NOT NULL CHECK (contact_method IN ('email', 'phone', 'telegram')),
      contact TEXT NOT NULL CHECK (length(trim(contact)) > 0)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS applications_owner_idx ON applications(owner_id);
  `);
}

export function saveApplication(db, application, ownerId) {
  const result = db.prepare(`
    INSERT INTO applications (owner_id, age, area, convenient_time, contact_method, contact)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(ownerId, application.age, application.area, application.convenientTime,
    application.contactMethod, application.contact);
  return Number(result.lastInsertRowid);
}

export function listApplications(db, user) {
  const columns = `a.id, a.owner_id, a.age, a.area, a.convenient_time, a.contact_method,
    a.contact, u.email AS owner_email`;
  const from = 'FROM applications a JOIN "user" u ON u.id = a.owner_id';
  if (user.role === 'parent') {
    return db.prepare(`SELECT ${columns} ${from} WHERE a.owner_id = ? ORDER BY a.id DESC`).all(user.id);
  }
  if (user.role === 'staff') {
    return db.prepare(`SELECT ${columns} ${from} ORDER BY a.id DESC`).all();
  }
  throw new Error('Неизвестная роль.');
}
