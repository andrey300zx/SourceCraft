import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { openDatabase, initializeApplications, saveApplication } from '../src/db.js';
import { initializeAuth, DEMO_USERS } from '../src/auth.js';
import { createRequestHandler } from '../src/app.js';

export const otherParent = {
  name: 'Второй тестовый родитель', email: 'other@ryadom.local',
  password: 'Uchebny-other', role: 'parent',
};
export const parent = DEMO_USERS[0];
export const staff = DEMO_USERS[1];
export const example = {
  age: 8, area: 'Тестовый район', convenientTime: 'Будни, 18:00–19:00',
  contactMethod: 'email', contact: 'parent@example.com',
};

export async function fixture({ path = ':memory:', secret = randomBytes(32).toString('base64url'), city, anotherParent = false } = {}) {
  const db = openDatabase(path);
  const server = createServer();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const demoUsers = anotherParent ? [...DEMO_USERS, otherParent] : DEMO_USERS;
    const auth = await initializeAuth({ db, baseURL: url, secret, demoUsers });
    initializeApplications(db);
    server.on('request', createRequestHandler({ db, auth, baseURL: url, city, logger: { error() {} } }));
    return {
      db, url, secret,
      close: async () => {
        await new Promise(resolve => server.close(resolve));
        db.close();
      },
    };
  } catch (error) {
    await new Promise(resolve => server.close(resolve));
    db.close();
    throw error;
  }
}
export function cookieHeaders(response) {
  return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
}
export function signIn(url, user) {
  return fetch(url + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
}
export async function login(url, user = parent) {
  const response = await signIn(url, user);
  if (response.status !== 200) throw new Error('Test login failed: ' + response.status);
  return cookieHeaders(response);
}
export function post(url, data, cookie = '') {
  return fetch(url + '/api/applications', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie, Origin: url }, body: JSON.stringify(data),
  });
}
export function getApplications(url, cookie = '', query = '') {
  return fetch(url + '/api/applications' + query, { headers: { cookie } });
}
export function rows(db) {
  return db.prepare('SELECT * FROM applications ORDER BY id').all().map(row => ({ ...row }));
}

// Небольшой набор для функциональной проверки границ страниц, не нагрузочный тест.
export function seedPaginationApplications(db, firstCount, secondCount) {
  const find = db.prepare('SELECT id FROM "user" WHERE email = ?');
  const first = find.get(parent.email).id;
  const second = find.get(otherParent.email).id;
  for (let i = 1; i <= Math.max(firstCount, secondCount); i++) {
    if (i <= firstCount) saveApplication(db, {
      ...example, area: 'Учебная заявка A-' + i, contact: `test-a-${i}@example.com`,
    }, first);
    if (i <= secondCount) saveApplication(db, {
      ...example, area: 'Учебная заявка B-' + i, contact: `test-b-${i}@example.com`,
    }, second);
  }
  return { first, second };
}
