import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';

const example = {
  age: 8, area: 'Тестовый район', convenientTime: 'Будни, 18:00–19:00',
  contactMethod: 'email', contact: 'parent@example.com',
};
const quiet = { error() {} };

async function start(db, city) {
  const server = createApp({ db, city, logger: quiet });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
async function post(url, data) {
  return fetch(url + '/api/applications', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
}
function rows(db) {
  return db.prepare('SELECT * FROM applications ORDER BY id').all().map(row => ({ ...row }));
}

test('Конфигурация по умолчанию без .env; неправильный порт отвергается', () => {
  assert.equal(readConfig({}).port, 5000);
  assert.equal(readConfig({}).city, '[городе]');
  assert.throws(() => readConfig({ PORT: '99999' }));
});

test('V1-01, V1-02, V1-09: точный текст первого экрана и форма, нет публичной выдачи заявок', async t => {
  const db = openDatabase(':memory:');
  const app = await start(db);
  t.after(async () => { await app.close(); db.close(); });
  const response = await fetch(app.url + '/');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('Успеете ли вы отвезти ребёнка на кружок после работы?'));
  assert.ok(html.includes('Вручную подберём несколько секций в [городе] и сразу покажем дорогу после работы, расписание и полную стоимость.'));
  assert.ok(html.includes('Оставить заявку на подбор'));
  assert.match(html, /href="#application"/);
  for (const field of ['age', 'area', 'convenientTime', 'contactMethod', 'contact']) {
    assert.ok(html.includes(`name="${field}"`));
  }
  assert.equal((await fetch(app.url + '/api/applications')).status, 405);
  assert.equal((await fetch(app.url + '/data/applications.db')).status, 404);
});

test('Город из окружения экранируется как текст', async t => {
  const db = openDatabase(':memory:');
  const app = await start(db, '<script>bad</script>');
  t.after(async () => { await app.close(); db.close(); });
  const html = await (await fetch(app.url)).text();
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(!html.includes('<script>bad</script>'));
});

test('V1-03, V1-06: запись сохраняется один раз, переживает перезапуск', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ryadom-api-'));
  const path = join(dir, 'applications.db');
  let db = openDatabase(path);
  let app = await start(db);
  try {
    const response = await post(app.url, example);
    assert.equal(response.status, 201);
    assert.equal((await response.json()).message, 'Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.');
    assert.deepEqual(rows(db), [{
      id: 1, age: 8, area: example.area,
      convenient_time: example.convenientTime, contact_method: 'email', contact: example.contact,
    }]);
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x => x.name), ['applications']);
    await app.close();
    db.close();
    db = openDatabase(path);
    app = await start(db);
    assert.equal((await fetch(app.url)).status, 200);
    assert.equal(rows(db).length, 1);
    assert.equal(rows(db)[0].contact, example.contact);
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('V1-04/05: все обязательные поля, возраста, типы и контакты проверяет Zod; ошибок без записи', async t => {
  const db = openDatabase(':memory:');
  const app = await start(db);
  t.after(async () => { await app.close(); db.close(); });

  const cases = [
    ...Object.keys(example).map(key => [key, Object.fromEntries(Object.entries(example).filter(([k]) => k !== key))]),
    ['age', { ...example, age: null }],
    ['age', { ...example, age: '8' }],
    ['age', { ...example, age: 3 }],
    ['age', { ...example, age: 13 }],
    ['age', { ...example, age: 8.5 }],
    ['area', { ...example, area: '  ' }],
    ['convenientTime', { ...example, convenientTime: '' }],
    ['contactMethod', { ...example, contactMethod: 'unsupported' }],
    ['contact', { ...example, contact: '' }],
    ['contact', { ...example, contact: 'wrong@email' }],
    ['contact', { ...example, contactMethod: 'phone', contact: 'abc' }],
    ['contact', { ...example, contactMethod: 'telegram', contact: 'not-a-username' }],
    ['_form', { ...example, extraField: 'not allowed' }],
  ];
  for (const [key, payload] of cases) {
    const response = await post(app.url, payload);
    assert.equal(response.status, 400, key);
    const data = await response.json();
    assert.ok(data.errors[key], JSON.stringify(data));
    assert.equal(rows(db).length, 0);
  }
  for (const application of [
    { ...example, age: 4, area: '  Тестовый район  ' },
    { ...example, age: 12, contactMethod: 'phone', contact: '+7 (000) 000-00-00' },
    { ...example, age: 8, contactMethod: 'telegram', contact: '@test_user' },
  ]) {
    assert.equal((await post(app.url, application)).status, 201);
  }
  assert.equal(rows(db).length, 3);
  assert.equal(rows(db)[0].area, 'Тестовый район');
});

test('API отклоняет повреждённый JSON, неправильный Content-Type и слишком большой запрос', async t => {
  const db = openDatabase(':memory:');
  const app = await start(db);
  t.after(async () => { await app.close(); db.close(); });
  const path = app.url + '/api/applications';
  for (const [type, body, status] of [
    ['application/json', '{oops', 400],
    ['application/json', ' '.repeat(17000), 413],
    ['text/plain', JSON.stringify(example), 415],
  ]) {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': type }, body });
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).message, 'string');
  }
  assert.equal(rows(db).length, 0);
});

test('V1-07: отказ записи не выдаёт подтверждения', async t => {
  const db = openDatabase(':memory:');
  // SQLite сам отклоняет запись: так проверяем реальный путь обработки ошибки.
  db.exec('PRAGMA query_only = ON');
  const app = await start(db);
  t.after(async () => { await app.close(); db.close(); });
  const response = await post(app.url, example);
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.match(body.message, /Не удалось сохранить/);
  assert.ok(!('id' in body));
  assert.equal(rows(db).length, 0);
});
