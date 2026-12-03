import { readConfig } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

try {
  const config = readConfig();
  const db = openDatabase(config.databasePath);
  const server = createApp({ db, city: config.city });
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Порт уже занят. Выберите другой PORT в .env.' : 'Ошибка запуска HTTP-сервера.');
    db.close();
    process.exitCode = 1;
  });
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`«Рядом» запущен: http://127.0.0.1:${config.port}/`);
  });

  function shutdown() {
    server.close(() => {
      db.close();
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error('Не удалось запустить «Рядом». Проверьте переменные окружения и доступность SQLite.', error.message);
  process.exitCode = 1;
}
