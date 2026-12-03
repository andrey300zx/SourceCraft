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

const APPLICATION_COLUMNS = `a.id, a.owner_id, a.age, a.area, a.convenient_time, a.contact_method,
  a.contact, u.email AS owner_email`;
const APPLICATION_FROM = 'FROM applications a JOIN "user" u ON u.id = a.owner_id';
export const PAGE_SIZE = 10;

// Одинаковая область доступа для подсчёта, страницы и локальной диагностики.
function listScope(user) {
  if (user.role === 'parent') return { where: 'WHERE a.owner_id = ?', params: [user.id] };
  if (user.role === 'staff') return { where: '', params: [] };
  throw new Error('Неизвестная роль.');
}

// Полный список используется только локальной командой db:list, не веб-маршрутами.
export function listApplications(db, user) {
  const { where, params } = listScope(user);
  return db.prepare(`SELECT ${APPLICATION_COLUMNS} ${APPLICATION_FROM} ${where} ORDER BY a.id DESC`).all(...params);
}

function normalizePage(value) {
  const raw = String(value ?? '');
  if (!/^[1-9]\d*$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) ? page : 1;
}

export function getApplicationPage(db, user, requestedPage) {
  const { where, params } = listScope(user);
  // Фильтр владельца применяется ДО COUNT и LIMIT/OFFSET, поэтому счётчики не раскрывают чужие заявки.
  const { total } = db.prepare(`SELECT COUNT(*) AS total ${APPLICATION_FROM} ${where}`).get(...params);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(normalizePage(requestedPage), totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const applications = db.prepare(`
    SELECT ${APPLICATION_COLUMNS} ${APPLICATION_FROM} ${where}
    ORDER BY a.id DESC LIMIT ? OFFSET ?
  `).all(...params, PAGE_SIZE, offset);
  return {
    applications,
    pagination: {
      page,
      pageSize: PAGE_SIZE,
      total,
      totalPages,
      from: applications.length ? offset + 1 : 0,
      to: applications.length ? offset + applications.length : 0,
    },
  };
}

