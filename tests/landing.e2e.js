import { test, expect } from '@playwright/test';
import { fixture, login, post, rows, parent, staff, otherParent, example, seedPaginationApplications } from './helpers.js';

const submit = page => page.getByRole('button', { name: /Отправить заявку/ }).click();

async function fill(page) {
  await page.locator('#age').fill('8');
  await page.locator('#area').fill('Тестовый район');
  await page.locator('#convenientTime').fill('Будни, 18:00–19:00');
  await page.locator('#contactMethod').selectOption('email');
  await page.locator('#contact').fill('parent@example.com');
}
async function fillLogin(page, user) {
  await page.getByLabel('Электронная почта').fill(user.email);
  await page.getByLabel('Пароль').fill(user.password);
  await page.getByRole('button', { name: 'Войти' }).click();
}
async function signOut(page) {
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Войти', exact: true }).first()).toBeVisible();
}

test('V2: вход родителя, первый экран V1, валидация, заявка, свой список и выход', async ({ page }) => {
  const env = await fixture();
  try {
    const jsErrors = [];
    const unexpectedConsoleErrors = [];
    page.on('pageerror', error => jsErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && !/Failed to load resource:.*(?:400|401|500)/.test(message.text())) {
        unexpectedConsoleErrors.push(message.text());
      }
    });
    await page.goto(env.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Успеете ли вы отвезти ребёнка на кружок после работы?');
    await expect(page.locator('.lead')).toHaveText('Вручную подберём несколько секций в [городе] и сразу покажем дорогу после работы, расписание и полную стоимость.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('link', { name: 'Оставить заявку на подбор' }).click();
    await expect(page).toHaveURL(/#application$/);
    await expect(page.locator('#application-form')).toBeVisible();
    await expect(page.locator('#age')).toBeDisabled();
    await expect(page.locator('#submit-button')).toBeDisabled();
    await page.locator('.auth-prompt').getByRole('link', { name: 'Войти' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await fillLogin(page, { ...parent, password: 'wrong-password' });
    await expect(page.locator('#login-error')).toContainText('Неверная электронная почта или пароль.');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(/\/#application$/);
    await expect(page.locator('#age')).toBeEnabled();
    await expect(page.locator('#submit-button')).toBeEnabled();

    const contactMethod = page.locator('#contactMethod');
    await expect(contactMethod.locator('option')).toHaveText(['Электронная почта', 'Телефон', 'Telegram']);
    await expect(contactMethod).toHaveValue('email');
    await expect(page.locator('#contact')).toHaveAttribute('placeholder', 'parent@example.com');
    await contactMethod.selectOption('phone');
    await expect(page.locator('#contact')).toHaveAttribute('inputmode', 'tel');
    await contactMethod.selectOption('telegram');
    await expect(page.locator('#contact')).toHaveAttribute('placeholder', '@username');
    await contactMethod.selectOption('email');

    await submit(page);
    await expect(page.locator('#form-error')).toBeVisible();
    for (const id of ['age-error', 'area-error', 'time-error', 'contact-error']) {
      await expect(page.locator('#' + id)).toBeVisible();
    }
    await expect(page.locator('#method-error')).toBeHidden();
    expect(rows(env.db)).toHaveLength(0);

    await fill(page);
    await page.locator('#age').fill('13');
    await submit(page);
    await expect(page.locator('#age-error')).toContainText('от 4 до 12 лет');
    await expect(page.locator('#area')).toHaveValue('Тестовый район');
    expect(rows(env.db)).toHaveLength(0);

    await page.locator('#age').fill('8');
    await page.locator('#contact').fill('bad');
    await submit(page);
    await expect(page.locator('#contact-error')).toContainText('корректный адрес');
    expect(rows(env.db)).toHaveLength(0);

    await page.locator('#contact').fill('parent@example.com');
    await submit(page);
    await expect(page.locator('#form-success')).toHaveText('Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.');
    await expect(page.locator('#form-error')).toBeHidden();
    await expect(page.locator('#age')).toHaveValue('');
    await expect(contactMethod).toHaveValue('email');
    const owner = env.db.prepare('SELECT id FROM "user" WHERE email=?').get(parent.email).id;
    expect(rows(env.db)).toHaveLength(1);
    expect(rows(env.db)[0]).toMatchObject({ owner_id: owner, age: 8, area: 'Тестовый район', contact: 'parent@example.com', contact_method: 'email' });

    await page.getByRole('link', { name: 'Посмотреть мои заявки' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои заявки');
    await expect(page.locator('.application-card')).toHaveCount(1);
    await expect(page.locator('.application-card')).toContainText('Тестовый район');
    await signOut(page);
    await page.goto(env.url + '/applications');
    await expect(page).toHaveURL(/\/login\?next=applications$/);
    await expect(page.locator('.application-card')).toHaveCount(0);
    expect(jsErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
  } finally {
    await env.close();
  }
});

test('V2: гость переадресован, родитель видит свои, сотрудник все входящие', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    const first = await login(env.url, parent);
    const second = await login(env.url, otherParent);
    expect((await post(env.url, { ...example, area: 'Заявка первого родителя' }, first)).status).toBe(201);
    expect((await post(env.url, { ...example, area: 'Заявка второго родителя', contact: 'other@example.com' }, second)).status).toBe(201);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(env.url + '/applications');
    await expect(page).toHaveURL(/\/login\?next=applications$/);
    await fillLogin(page, parent);
    await expect(page).toHaveURL(/\/applications$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои заявки');
    await expect(page.locator('.application-card')).toHaveCount(1);
    await expect(page.locator('.application-card')).toContainText('Заявка первого родителя');
    await expect(page.getByText('Заявка второго родителя', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await signOut(page);
    await page.goto(env.url + '/applications');
    await fillLogin(page, staff);
    await expect(page).toHaveURL(/\/applications$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Входящие заявки');
    await expect(page.locator('.application-card')).toHaveCount(2);
    await expect(page.getByText(parent.email, { exact: true })).toBeVisible();
    await expect(page.getByText(otherParent.email, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('link', { name: 'На главную' }).click();
    await expect(page.getByText('Вы вошли как сотрудник')).toBeVisible();
    await expect(page.locator('#submit-button')).toBeDisabled();
    expect(errors).toEqual([]);
  } finally {
    await env.close();
  }
});

test('V1-07: при отказе SQLite нет ложного подтверждения, форма сохраняет данные', async ({ page }) => {
  const env = await fixture();
  try {
    await page.goto(env.url + '/login');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(/\/#application$/);
    env.db.exec('PRAGMA query_only = ON');
    await fill(page);
    await submit(page);
    await expect(page.locator('#form-error')).toContainText('Не удалось сохранить заявку');
    await expect(page.locator('#form-success')).toBeHidden();
    await expect(page.locator('#age')).toHaveValue('8');
    expect(rows(env.db)).toHaveLength(0);
  } finally {
    await env.close();
  }
});

test('V3: три сценария подряд; навигация, диапазоны и изоляция заявок при нескольких страницах', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    const { first } = seedPaginationApplications(env.db, 12, 10);
    const errors = [];
    const consoleErrors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    // Сценарий 1: родитель открывает лендинг и после входа отправляет заявку.
    await page.goto(env.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Успеете ли вы отвезти ребёнка на кружок после работы?');
    await page.getByRole('link', { name: 'Оставить заявку на подбор' }).click();
    await page.locator('.auth-prompt').getByRole('link', { name: 'Войти' }).click();
    await fillLogin(page, parent);
    await expect(page).toHaveURL(/\/#application$/);
    await fill(page);
    await page.locator('#area').fill('Новая учебная заявка V3');
    await submit(page);
    await expect(page.locator('#form-success')).toContainText('Заявка принята.');
    expect(rows(env.db)).toHaveLength(23);
    expect(rows(env.db).at(-1)).toMatchObject({ owner_id: first, area: 'Новая учебная заявка V3' });
    await signOut(page);

    // Сценарий 2: родитель снова входит, просматривает свои заявки на двух страницах.
    await page.goto(env.url + '/applications');
    await expect(page).toHaveURL(/\/login\?next=applications$/);
    await fillLogin(page, parent);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои заявки');

    const topNav = page.getByRole('navigation', { name: 'Страницы заявок вверху' });
    const cardTitles = () => page.locator('.application-title h2').allTextContents();
    const titleIds = ids => ids.map(row => 'Заявка №' + row.id);
    const own = rows(env.db).reverse().filter(row => row.owner_id === first);
    await expect(page.locator('.list-count')).toHaveText('Всего: 13');
    await expect(page.locator('.list-range')).toHaveText(/Показано 1–10 из 13.*Страница 1 из 2/);
    await expect(page.locator('.application-card')).toHaveCount(10);
    await expect(page.locator('.application-card').first()).toContainText('Новая учебная заявка V3');
    const firstOwn = await cardTitles();
    expect(firstOwn).toEqual(titleIds(own.slice(0, 10)));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await topNav.getByRole('link', { name: 'Следующая страница' }).click();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(page.locator('.list-range')).toHaveText(/Показано 11–13 из 13.*Страница 2 из 2/);
    await expect(page.locator('.application-card')).toHaveCount(3);
    await expect(topNav.getByRole('link', { name: 'Следующая страница' })).toHaveCount(0);
    expect([...firstOwn, ...await cardTitles()]).toEqual(titleIds(own));
    await expect(page.getByText(/Учебная заявка B-/)).toHaveCount(0);
    await signOut(page);

    // Сценарий 3: сотрудник входит и просматривает все 23 заявки через навигацию.
    await page.goto(env.url + '/applications');
    await fillLogin(page, staff);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Входящие заявки');
    const all = rows(env.db).reverse();
    await expect(page.locator('.list-count')).toHaveText('Всего: 23');
    await expect(page.locator('.list-range')).toHaveText(/Показано 1–10 из 23.*Страница 1 из 3/);
    await expect(page.locator('.application-card')).toHaveCount(10);
    await expect(topNav.getByRole('link', { name: 'Предыдущая страница' })).toHaveCount(0);
    const seen = await cardTitles();
    await topNav.getByRole('link', { name: 'Следующая страница' }).click();
    await expect(page.locator('.list-range')).toHaveText(/Показано 11–20 из 23.*Страница 2 из 3/);
    await expect(page.locator('.application-card')).toHaveCount(10);
    seen.push(...await cardTitles());
    await page.getByRole('navigation', { name: 'Страницы заявок внизу' }).getByRole('link', { name: 'Следующая страница' }).click();
    await expect(page).toHaveURL(/\?page=3$/);
    await expect(page.locator('.list-range')).toHaveText(/Показано 21–23 из 23.*Страница 3 из 3/);
    await expect(page.locator('.application-card')).toHaveCount(3);
    await expect(topNav.getByRole('link', { name: 'Следующая страница' })).toHaveCount(0);
    seen.push(...await cardTitles());
    expect(seen).toEqual(titleIds(all));
    expect(new Set(seen).size).toBe(23);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await topNav.getByRole('link', { name: 'Предыдущая страница' }).click();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(page.locator('.application-card')).toHaveCount(10);
    await topNav.getByRole('link', { name: 'Страница 1', exact: true }).click();
    await expect(page).toHaveURL(/\?page=1$/);
    expect(await cardTitles()).toEqual(titleIds(all.slice(0, 10)));
    await signOut(page);
    await page.goto(env.url + '/applications?page=2');
    await expect(page).toHaveURL(/\/login\?next=applications&page=2$/);
    expect(errors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    await env.close();
  }
});

test('RC-02/03/04: возврат на страницу 2 для родителя и сотрудника, в том числе после неверного пароля', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    const { first } = seedPaginationApplications(env.db, 13, 10);
    await page.goto(env.url + '/applications?page=2');
    await expect(page).toHaveURL(env.url + '/login?next=applications&page=2');
    await expect(page.locator('.application-card')).toHaveCount(0);
    await fillLogin(page, { ...parent, password: 'wrong-password' });
    await expect(page.locator('#login-error')).toContainText('Неверная электронная почта или пароль.');
    await expect(page).toHaveURL(env.url + '/login?next=applications&page=2');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/applications?page=2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои заявки');
    await expect(page.locator('.list-count')).toHaveText('Всего: 13');
    await expect(page.locator('.list-range')).toHaveText(/Показано 11–13 из 13.*Страница 2 из 2/);
    await expect(page.locator('.application-card')).toHaveCount(3);
    const own = rows(env.db).reverse().filter(row => row.owner_id === first).slice(10);
    expect(await page.locator('.application-title h2').allTextContents()).toEqual(own.map(row => 'Заявка №' + row.id));
    await expect(page.getByText(/Учебная заявка B-/)).toHaveCount(0);
    await signOut(page);

    await page.goto(env.url + '/applications?page=2');
    await expect(page).toHaveURL(env.url + '/login?next=applications&page=2');
    await fillLogin(page, staff);
    await expect(page).toHaveURL(env.url + '/applications?page=2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Входящие заявки');
    await expect(page.locator('.list-count')).toHaveText('Всего: 23');
    await expect(page.locator('.list-range')).toHaveText(/Показано 11–20 из 23.*Страница 2 из 3/);
    await expect(page.locator('.application-card')).toHaveCount(10);
    expect(await page.locator('.application-title h2').allTextContents()).toEqual(rows(env.db).reverse().slice(10, 20).map(row => 'Заявка №' + row.id));
  } finally { await env.close(); }
});

test('RC-05: неверный номер возвращает на первую страницу, допустимый большой номер ограничивается после входа; пустой список', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    seedPaginationApplications(env.db, 13, 10);
    await page.goto(env.url + '/applications?page=2.5');
    await expect(page).toHaveURL(env.url + '/login?next=applications');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/applications');
    await expect(page.locator('.list-range')).toHaveText(/Показано 1–10 из 13.*Страница 1 из 2/);
    await signOut(page);
    // Непосредственный URL входа не может обойти валидацию параметра page.
    await page.goto(env.url + '/login?next=applications&page=2%0A');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/applications');
    await expect(page.locator('.list-range')).toHaveText(/Страница 1 из 2/);
    await signOut(page);
    const high = String(Number.MAX_SAFE_INTEGER);
    await page.goto(env.url + '/applications?page=' + high);
    await expect(page).toHaveURL(env.url + '/login?next=applications&page=' + high);
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/applications?page=' + high);
    await expect(page.locator('.list-range')).toHaveText(/Показано 11–13 из 13.*Страница 2 из 2/);
    await expect(page.locator('.application-card')).toHaveCount(3);
    await signOut(page);
    // Изолированный пустой набор без удаления ранее созданных тестовых заявок.
    const empty = await fixture();
    try {
      await page.goto(empty.url + '/applications?page=2');
      await expect(page).toHaveURL(empty.url + '/login?next=applications&page=2');
      await fillLogin(page, parent);
      await expect(page).toHaveURL(empty.url + '/applications?page=2');
      await expect(page.locator('.list-count')).toHaveText('Всего: 0');
      await expect(page.locator('.list-range')).toHaveText(/Заявок нет.*Страница 1 из 1/);
      await expect(page.locator('.application-card')).toHaveCount(0);
      await expect(page.getByText('У вас пока нет заявок')).toBeVisible();
    } finally { await empty.close(); }
  } finally { await env.close(); }
});

test('RC-06: произвольные next и page не перенаправляют за пределы приложения или не расширяют доступ', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    const { second } = seedPaginationApplications(env.db, 13, 10);
    const outside = [];
    // Даже при регрессии тест не отправляет запросы на внешний адрес.
    await page.route('**/*', async route => {
      if (new URL(route.request().url()).origin !== env.url) {
        outside.push(route.request().url());
        await route.abort();
      } else await route.continue();
    });
    for (const target of ['https://example.invalid', '//example.invalid']) {
      await page.goto(env.url + '/login?next=' + encodeURIComponent(target) + '&page=2&role=staff');
      await fillLogin(page, parent);
      await expect(page).toHaveURL(env.url + '/#application');
      await signOut(page);
    }
    await page.goto(env.url + '/login?next=applications&page=' + encodeURIComponent('//example.invalid') + '&role=staff&owner_id=' + second);
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/applications');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои заявки');
    await expect(page.locator('.list-count')).toHaveText('Всего: 13');
    await expect(page.locator('.list-range')).toHaveText(/Страница 1 из 2/);
    await expect(page.getByText(/Учебная заявка B-/)).toHaveCount(0);
    expect(outside).toEqual([]);
  } finally { await env.close(); }
});

test('RC-07: обычный вход обеих ролей и уже авторизованный прямой переход сохранены', async ({ page }) => {
  const env = await fixture({ anotherParent: true });
  try {
    seedPaginationApplications(env.db, 13, 10);
    await page.goto(env.url + '/login');
    await fillLogin(page, parent);
    await expect(page).toHaveURL(env.url + '/#application');
    await expect(page.locator('#submit-button')).toBeEnabled();
    await page.goto(env.url + '/applications?page=2');
    await expect(page).toHaveURL(env.url + '/applications?page=2');
    await expect(page.locator('.list-range')).toHaveText(/Страница 2 из 2/);
    await signOut(page);
    await page.goto(env.url + '/login');
    await fillLogin(page, staff);
    await expect(page).toHaveURL(env.url + '/applications');
    await expect(page.locator('.list-range')).toHaveText(/Страница 1 из 3/);
    await page.goto(env.url + '/applications?page=2');
    await expect(page).toHaveURL(env.url + '/applications?page=2');
    await expect(page.locator('.list-range')).toHaveText(/Страница 2 из 3/);
  } finally { await env.close(); }
});
