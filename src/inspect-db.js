import { DatabaseSync } from 'node:sqlite';
import { readConfig } from './config.js';
import { listApplications } from './db.js';

try {
  const { databasePath } = readConfig();
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    // Только локальная диагностическая команда для владельца проекта, не веб-API.
    console.table(listApplications(db, { role: 'staff' }));
  } finally {
    db.close();
  }
} catch {
  console.error('База V2 недоступна. Запустите приложение и проверьте DATABASE_PATH.');
  process.exitCode = 1;
}
