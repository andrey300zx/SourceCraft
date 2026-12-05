import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { readConfig } from '../src/config.js';
import { getAuthSecret } from '../src/auth-secret.js';
import { openDatabase } from '../src/db.js';
import { fixture, login, signIn, cookieHeaders, post, getApplications, rows, parent, staff, otherParent, example, seedPaginationApplications } from './helpers.js';

test('Конфигурация V2, локальный ключ Better Auth сохраняется, некорректный ключ отклоняется', () => {
  const config = readConfig({});
  assert.equal(config.port, 5000);
  assert.equal(config.city, '[городе]');
  assert.match(config.databasePath, /applications-v2\.db$/);
  assert.throws(() => readConfig({ PORT: '99999' }));
  assert.throws(() => readConfig({ BETTER_AUTH_SECRET: 'short' }));
  const dir = mkdtempSync(join(tmpdir(), 'ryadom-secret-'));
  try {
    const cfg = { databasePath: join(dir, 'app.db') };
    const first = getAuthSecret(cfg);
    assert.ok(first.length >= 32);
    assert.equal(getAuthSecret(cfg), first);
    assert.equal(readFileSync(cfg.databasePath + '.auth-secret', 'utf8').trim(), first);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('V2-02: Better Auth создаёт учебные учётные записи, хеши и сессии; неверный пароль отклонён', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const users = env.db.prepare('SELECT email, role FROM "user" ORDER BY email').all().map(row => ({ ...row }));
  assert.deepEqual(users, [{ email: parent.email, role: 'parent' }, { email: staff.email, role: 'staff' }]);
  const names = env.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  for (const name of ['user', 'account', 'session', 'verification', 'applications']) assert.ok(names.includes(name));
  const credentials = env.db.prepare('SELECT providerId, password FROM account').all();
  assert.equal(credentials.length, 2);
  for (const account of credentials) {
    assert.equal(account.providerId, 'credential');
    assert.ok(typeof account.password === 'string' && account.password.length > 0);
    assert.notEqual(account.password, parent.password);
    assert.notEqual(account.password, staff.password);
  }
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM session').get().n, 0);
  const wrong = await signIn(env.url, { ...parent, password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM session').get().n, 0);
  for (const user of [parent, staff]) {
    const response = await signIn(env.url, user);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, user.role);
    const cookies = response.headers.getSetCookie();
    assert.ok(cookies.some(value => /session_token=.*httponly/i.test(value)));
    assert.ok(cookies.some(value => /samesite=lax/i.test(value)));
    assert.ok(cookieHeaders(response));
  }
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM session').get().n, 2);
});

test('V2-04: лендинг гостя, защищённый список по URL и API; закрыты регистрация и изменение роли', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const response = await fetch(env.url);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('Успеете ли вы отвезти ребёнка на кружок после работы?'));
  assert.ok(html.includes('Вручную подберём несколько секций в [городе] и сразу покажем дорогу после работы, расписание и полную стоимость.'));
  assert.ok(html.includes('Оставить заявку на подбор'));
  assert.match(html, /href="#application"/);
  assert.match(html, /Войдите, чтобы оставить заявку/);
  for (const field of ['age', 'area', 'convenientTime', 'contactMethod', 'contact']) assert.ok(html.includes(`name="${field}"`));
  const list = await fetch(env.url + '/applications', { redirect: 'manual' });
  assert.equal(list.status, 302);
  assert.equal(list.headers.get('location'), '/login?next=applications');
  assert.equal(await list.text(), '');
  assert.equal((await getApplications(env.url)).status, 401);
  assert.equal((await post(env.url, example)).status, 401);
  assert.equal((await getApplications(env.url, 'better-auth.session_token=invalid')).status, 401);
  assert.equal((await fetch(env.url + '/applications.html')).status, 404);
  assert.equal((await fetch(env.url + '/data/applications-v2.db')).status, 404);
  for (const path of ['sign-up/email', 'update-user', 'admin/create-user']) {
    const result = await fetch(env.url + '/api/auth/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: env.url },
      body: JSON.stringify({ email: 'new@ryadom.local', password: 'test-password', role: 'staff' }),
    });
    assert.equal(result.status, 404);
  }
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM "user"').get().n, 2);
  assert.equal(rows(env.db).length, 0);
});

test('V2-03/04: владелец из cookie; два родителя изолированы, сотрудник видит обе заявки', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  const a = await login(env.url, parent);
  const b = await login(env.url, otherParent);
  const s = await login(env.url, staff);
  const idA = env.db.prepare('SELECT id FROM "user" WHERE email=?').get(parent.email).id;
  const idB = env.db.prepare('SELECT id FROM "user" WHERE email=?').get(otherParent.email).id;

  assert.equal((await post(env.url, { ...example, owner_id: idB }, a)).status, 400);
  assert.equal((await post(env.url, { ...example, ownerId: idB, role: 'staff' }, a)).status, 400);
  assert.equal((await post(env.url, example, s)).status, 403);
  assert.equal(rows(env.db).length, 0);
  const one = await post(env.url, example, a);
  assert.equal(one.status, 201);
  assert.equal((await one.json()).message, 'Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.');
  const second = { ...example, area: '<img src=x onerror=alert(1)>', contact: 'second@example.com' };
  assert.equal((await post(env.url, second, b)).status, 201);
  assert.deepEqual(rows(env.db).map(row => row.owner_id), [idA, idB]);
  const ownerColumn = env.db.prepare('PRAGMA table_info(applications)').all().find(row => row.name === 'owner_id');
  assert.equal(ownerColumn.notnull, 1);
  assert.ok(env.db.prepare('PRAGMA foreign_key_list(applications)').all().some(row => row.from === 'owner_id' && row.table === 'user'));
  assert.throws(() => env.db.prepare('INSERT INTO applications (owner_id,age,area,convenient_time,contact_method,contact) VALUES (?,8,?,?,?,?)').run('unknown', 'test', '18:00', 'email', 'x@example.com'), /FOREIGN KEY/);
  // Параметр URL подмены владельца или роли не влияет на фильтрацию.
  for (const [cookie, ids] of [[a, [idA]], [b, [idB]], [s, [idB, idA]]]) {
    const response = await getApplications(env.url, cookie, '?owner_id=' + idB + '&role=staff');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await response.json()).applications.map(item => item.owner_id), ids);
  }
  const aPage = await (await fetch(env.url + '/applications', { headers: { cookie: a } })).text();
  assert.ok(aPage.includes('Мои заявки') && aPage.includes(example.area));
  assert.ok(!aPage.includes(second.contact) && !aPage.includes(otherParent.email));
  const staffPage = await (await fetch(env.url + '/applications', { headers: { cookie: s } })).text();
  assert.ok(staffPage.includes('Входящие заявки') && staffPage.includes(example.contact) && staffPage.includes(second.contact));
  assert.ok(staffPage.includes(parent.email) && staffPage.includes(otherParent.email));
  assert.ok(staffPage.includes('&lt;img src=x onerror=alert(1)&gt;') && !staffPage.includes('<img src=x onerror=alert(1)>'));
});

test('V2-02/04: выход отзывает сессию; истёкшая сессия недействительна', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const cookie = await login(env.url);
  assert.equal((await getApplications(env.url, cookie)).status, 200);
  const response = await fetch(env.url + '/api/auth/sign-out', {
    method: 'POST', headers: { cookie, Origin: env.url, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(response.status, 200);
  assert.ok(response.headers.getSetCookie().some(value => /max-age=0/i.test(value)));
  assert.equal((await getApplications(env.url, cookie)).status, 401);
  assert.equal((await post(env.url, example, cookie)).status, 401);
  assert.equal((await fetch(env.url + '/applications', { headers: { cookie }, redirect: 'manual' })).status, 302);
  const expired = await login(env.url);
  env.db.exec('UPDATE session SET expiresAt = 0');
  assert.equal((await getApplications(env.url, expired)).status, 401);
});

test('V2-03/V1-06: заявка сохраняется, при повторном запуске нет дубликатов аккаунтов и заявок', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ryadom-v2-api-'));
  const path = join(dir, 'applications.db');
  let env = await fixture({ path });
  try {
    const cookie = await login(env.url);
    assert.equal((await post(env.url, example, cookie)).status, 201);
    const first = rows(env.db);
    const ids = env.db.prepare('SELECT id FROM "user" ORDER BY email').all().map(row => row.id);
    const secret = env.secret;
    await env.close();
    env = await fixture({ path, secret });
    assert.deepEqual(rows(env.db), first);
    assert.deepEqual(env.db.prepare('SELECT id FROM "user" ORDER BY email').all().map(row => row.id), ids);
    assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM account').get().n, 2);
    const next = await login(env.url);
    assert.equal((await (await getApplications(env.url, next)).json()).applications.length, 1);
  } finally {
    await env.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Переход с V1 не изменяет анонимную базу и не присваивает её записи родителю', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ryadom-v1-db-'));
  const path = join(dir, 'v1.db');
  try {
    let old = new DatabaseSync(path);
    old.exec("CREATE TABLE applications (id INTEGER PRIMARY KEY, area TEXT); INSERT INTO applications(area) VALUES('legacy');");
    old.close();
    const before = readFileSync(path);
    assert.throws(() => openDatabase(path), /Обнаружена база V1 без владельцев/);
    assert.deepEqual(readFileSync(path), before);
    old = new DatabaseSync(path);
    assert.equal(old.prepare('SELECT area FROM applications').get().area, 'legacy');
    old.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('V1-04/05: Zod проверяет каждое обязательное поле, тип, возраст и контакты', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const cookie = await login(env.url);
  const invalid = [
    ...Object.keys(example).map(key => [key, Object.fromEntries(Object.entries(example).filter(([k]) => k !== key))]),
    ['age', { ...example, age: null }], ['age', { ...example, age: '8' }],
    ['age', { ...example, age: 3 }], ['age', { ...example, age: 13 }], ['age', { ...example, age: 8.5 }],
    ['area', { ...example, area: '  ' }], ['convenientTime', { ...example, convenientTime: '' }],
    ['contactMethod', { ...example, contactMethod: 'unsupported' }],
    ['contact', { ...example, contact: '' }], ['contact', { ...example, contact: 'wrong@email' }],
    ['contact', { ...example, contactMethod: 'phone', contact: 'abc' }],
    ['contact', { ...example, contactMethod: 'telegram', contact: 'not-a-username' }],
    ['_form', { ...example, extraField: 'not allowed' }],
  ];
  for (const [key, payload] of invalid) {
    const response = await post(env.url, payload, cookie);
    assert.equal(response.status, 400, key);
    assert.ok((await response.json()).errors[key]);
    assert.equal(rows(env.db).length, 0);
  }
  for (const application of [
    { ...example, age: 4, area: '  Тестовый район  ' },
    { ...example, age: 12, contactMethod: 'phone', contact: '+7 (000) 000-00-00' },
    { ...example, age: 8, contactMethod: 'telegram', contact: '@test_user' },
  ]) assert.equal((await post(env.url, application, cookie)).status, 201);
  assert.equal(rows(env.db).length, 3);
  assert.equal(rows(env.db)[0].area, 'Тестовый район');
});

test('API отклоняет повреждённый JSON, неверный Content-Type, большой запрос и чужой origin', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const cookie = await login(env.url);
  const path = env.url + '/api/applications';
  for (const [type, body, status, origin] of [
    ['application/json', '{oops', 400, env.url],
    ['application/json', ' '.repeat(17000), 413, env.url],
    ['text/plain', JSON.stringify(example), 415, env.url],
    ['application/json', JSON.stringify(example), 403, 'https://other.example'],
  ]) {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': type, cookie, Origin: origin }, body });
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).message, 'string');
  }
  assert.equal(rows(env.db).length, 0);
});

test('V1-07: при реальном отказе записи SQLite подтверждения нет', async t => {
  const env = await fixture();
  t.after(() => env.close());
  const cookie = await login(env.url);
  env.db.exec('PRAGMA query_only = ON');
  const response = await post(env.url, example, cookie);
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.match(body.message, /Не удалось сохранить/);
  assert.ok(!('id' in body));
  assert.equal(rows(env.db).length, 0);
});

test('Город из окружения экранируется как текст', async t => {
  const env = await fixture({ city: '<script>bad</script>' });
  t.after(() => env.close());
  const html = await (await fetch(env.url)).text();
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(!html.includes('<script>bad</script>'));
});


test('V3: сервер выбирает по 10 записей после фильтрации по владельцу; все страницы без повторов', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  const { first, second } = seedPaginationApplications(env.db, 13, 10);
  const all = rows(env.db).reverse();
  const parentCookie = await login(env.url, parent);
  const otherCookie = await login(env.url, otherParent);
  const staffCookie = await login(env.url, staff);
  for (const [cookie, expected] of [
    [staffCookie, all],
    [parentCookie, all.filter(row => row.owner_id === first)],
    [otherCookie, all.filter(row => row.owner_id === second)],
  ]) {
    const totalPages = Math.ceil(expected.length / 10);
    const ids = [];
    for (let page = 1; page <= totalPages; page++) {
      const response = await getApplications(env.url, cookie, `?page=${page}&owner_id=${second}&role=staff&pageSize=1000&limit=1000`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const { applications, pagination } = await response.json();
      const from = (page - 1) * 10;
      const batch = expected.slice(from, from + 10);
      assert.deepEqual(applications.map(row => row.id), batch.map(row => row.id));
      assert.deepEqual(pagination, { page, pageSize: 10, total: expected.length, totalPages, from: from + 1, to: from + batch.length });
      ids.push(...applications.map(row => row.id));
    }
    assert.deepEqual(ids, expected.map(row => row.id));
    assert.equal(new Set(ids).size, ids.length);
  }
  const firstPage = await (await getApplications(env.url, staffCookie)).json();
  assert.deepEqual(firstPage.pagination, { page: 1, pageSize: 10, total: 23, totalPages: 3, from: 1, to: 10 });
  // Гость не получает даже количество заявок; смена номера не меняет контроль доступа.
  const denied = await getApplications(env.url, '', '?page=2');
  assert.equal(denied.status, 401);
  assert.ok(!('pagination' in await denied.json()));
  const html = await (await fetch(env.url + '/applications?page=2', { headers: { cookie: parentCookie } })).text();
  assert.ok(html.includes('Всего: 13') && html.includes('Показано 11–13 из 13'));
  assert.ok(html.includes('Страница 2 из 2'));
  assert.ok(!html.includes('Учебная заявка B-') && !html.includes(otherParent.email));
});

test('V3: некорректные номера и слишком большие значения безопасно нормализуются', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  seedPaginationApplications(env.db, 13, 10);
  const staffCookie = await login(env.url, staff);
  const expectedFirst = rows(env.db).reverse().slice(0, 10).map(row => row.id);
  for (const value of ['0', '-1', 'abc', '2.5', '1e3', '9007199254740992', '', '01', 'Infinity', '1;DROP TABLE applications']) {
    const response = await getApplications(env.url, staffCookie, '?page=' + encodeURIComponent(value));
    assert.equal(response.status, 200, value);
    const { applications, pagination } = await response.json();
    assert.equal(pagination.page, 1, value);
    assert.deepEqual(applications.map(row => row.id), expectedFirst, value);
  }
  const last = await (await getApplications(env.url, staffCookie, '?page=999999')).json();
  assert.deepEqual(last.pagination, { page: 3, pageSize: 10, total: 23, totalPages: 3, from: 21, to: 23 });
  assert.equal(last.applications.length, 3);
  const parentCookie = await login(env.url, parent);
  const parentLast = await (await getApplications(env.url, parentCookie, '?page=3')).json();
  assert.equal(parentLast.pagination.totalPages, 2);
  assert.equal(parentLast.pagination.page, 2);
  assert.equal(parentLast.applications.length, 3);
});

test('V3: пустой список и ровно одна страница; корректный счётчик, без лишней навигации', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  const a = await login(env.url, parent);
  const empty = await (await getApplications(env.url, a, '?page=999')).json();
  assert.deepEqual(empty, { applications: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1, from: 0, to: 0 } });
  const html = await (await fetch(env.url + '/applications?page=999', { headers: { cookie: a } })).text();
  assert.ok(html.includes('У вас пока нет заявок'));
  assert.ok(!html.includes('class="pagination"'));
  seedPaginationApplications(env.db, 10, 0);
  const response = await (await getApplications(env.url, a, '?page=2')).json();
  assert.deepEqual(response.pagination, { page: 1, pageSize: 10, total: 10, totalPages: 1, from: 1, to: 10 });
  assert.equal(response.applications.length, 10);
  const one = await (await fetch(env.url + '/applications?page=2', { headers: { cookie: a } })).text();
  assert.ok(one.includes('Показано 1–10 из 10'));
  assert.ok(!one.includes('class="pagination"'));
});

test('RC-01/05/06: гость сохраняет только корректный номер страницы; API не раскрывает данные', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  const { second } = seedPaginationApplications(env.db, 13, 10);
  for (const value of ['2', '1', '999999', String(Number.MAX_SAFE_INTEGER)]) {
    const page = await fetch(env.url + '/applications?page=' + value + '&role=staff&owner_id=' + second + '&next=https%3A%2F%2Fexample.invalid', { redirect: 'manual' });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login?next=applications&page=' + value);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(await page.text(), '');
  }
  for (const value of [null, '', '0', '-1', '2.5', 'abc', '02', '1e3', '9007199254740992', '//example.invalid', '2&role=staff', ' 2', '2 ', '2\n', '2\r', '2\t']) {
    const suffix = value === null ? '' : '?page=' + encodeURIComponent(value);
    const page = await fetch(env.url + '/applications' + suffix, { redirect: 'manual' });
    assert.equal(page.status, 302, String(value));
    assert.equal(page.headers.get('location'), '/login?next=applications', String(value));
    assert.equal(await page.text(), '');
  }
  const denied = await getApplications(env.url, '', '?page=2&role=staff&owner_id=' + second);
  assert.equal(denied.status, 401);
  const body = await denied.json();
  assert.ok(!('applications' in body) && !('pagination' in body));
});

test('RC-07/R4: прямой адрес доступен только с действующей сессией; выход и истечение возвращают к входу с page', async t => {
  const env = await fixture({ anotherParent: true });
  t.after(() => env.close());
  seedPaginationApplications(env.db, 13, 10);
  const cookie = await login(env.url, parent);
  const valid = await fetch(env.url + '/applications?page=2', { headers: { cookie }, redirect: 'manual' });
  assert.equal(valid.status, 200);
  const html = await valid.text();
  assert.ok(html.includes('Мои заявки') && html.includes('Показано 11–13 из 13'));
  assert.ok(!html.includes('Учебная заявка B-'));
  const loggedOut = await fetch(env.url + '/api/auth/sign-out', {
    method: 'POST', headers: { cookie, Origin: env.url, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(loggedOut.status, 200);
  const expired = await login(env.url, parent);
  env.db.exec('UPDATE session SET expiresAt = 0');
  for (const invalid of [cookie, expired, 'better-auth.session_token=invalid']) {
    const response = await fetch(env.url + '/applications?page=2', { headers: { cookie: invalid }, redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/login?next=applications&page=2');
    assert.equal(await response.text(), '');
    assert.equal((await getApplications(env.url, invalid, '?page=2')).status, 401);
  }
});
