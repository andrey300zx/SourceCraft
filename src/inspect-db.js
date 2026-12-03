import { DatabaseSync } from 'node:sqlite';
import { readConfig } from './config.js';

try {
  const { databasePath } = readConfig();
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    console.table(db.prepare('SELECT id, age, area, convenient_time, contact_method, contact FROM applications ORDER BY id').all());
  } finally {
    db.close();
  }
} catch {
  console.error('База недоступна. Запустите приложение и проверьте DATABASE_PATH.');
  process.exitCode = 1;
}
