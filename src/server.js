import { readConfig } from './config.js';
import { openDatabase, initializeApplications } from './db.js';
import { initializeAuth } from './auth.js';
import { getAuthSecret } from './auth-secret.js';
import { createApp } from './app.js';

let db;
try {
  const config = readConfig();
  db = openDatabase(config.databasePath);
  const auth = await initializeAuth({ db, baseURL: config.baseURL, secret: getAuthSecret(config) });
  initializeApplications(db);
  const server = createApp({ db, auth, baseURL: config.baseURL, city: config.city });
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Порт уже занят. Выберите другой PORT в .env.' : 'Ошибка запуска HTTP-сервера.');
    db.close();
    process.exitCode = 1;
  });
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`«Рядом» V2 запущен: ${config.baseURL}/`);
  });

  function shutdown() {
    server.close(() => db.close());
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  if (db) db.close();
  console.error('Не удалось запустить «Рядом». Проверьте переменные окружения и SQLite.');
  // Не печатаем настройки/секреты; даём только безопасную подсказку для старой базы.
  if (error.message.startsWith('Обнаружена база V1')) console.error(error.message);
  process.exitCode = 1;
}
