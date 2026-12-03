import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

// Это ключ подписи для Better Auth, не пароль, токен или самодельная сессия.
// При отсутствии переменной окружения генерируется один раз для локальной базы.
export function getAuthSecret({ databasePath, authSecret }) {
  if (authSecret) return authSecret;
  const path = databasePath + '.auth-secret';
  try {
    writeFileSync(path, randomBytes(32).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const secret = readFileSync(path, 'utf8').trim();
  if (secret.length < 32) throw new Error('Некорректный локальный ключ Better Auth.');
  return secret;
}
