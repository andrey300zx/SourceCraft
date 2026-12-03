import { test, expect } from '@playwright/test';
import { once } from 'node:events';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';

async function fixture() {
  const db = openDatabase(':memory:');
  const server = createApp({ db, logger: { error() {} } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  // Возвращаем функцию очистки для finally.
  return { db, url, close: async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  } };
}
const submit = page => page.getByRole('button', { name: /Отправить заявку/ }).click();

async function fill(page) {
  await page.locator('#age').fill('8');
  await page.locator('#area').fill('Тестовый район');
  await page.locator('#convenientTime').fill('Будни, 18:00–19:00');
  await page.locator('#contactMethod').selectOption('email');
  await page.locator('#contact').fill('parent@example.com');
}

test('Первый экран, ошибки, успешная заявка; без необработанных ошибок JavaScript', async ({ page }) => {
  const env = await fixture();
  try {
    const jsErrors = [];
    const unexpectedConsoleErrors = [];
    page.on('pageerror', error => jsErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && !/Failed to load resource:.*(?:400|500)/.test(message.text())) {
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
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM applications').get().n).toBe(0);

    await fill(page);
    await page.locator('#age').fill('13');
    await submit(page);
    await expect(page.locator('#age-error')).toContainText('от 4 до 12 лет');
    await expect(page.locator('#area')).toHaveValue('Тестовый район');
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM applications').get().n).toBe(0);

    await page.locator('#age').fill('8');
    await page.locator('#contact').fill('bad');
    await submit(page);
    await expect(page.locator('#contact-error')).toContainText('корректный адрес');
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM applications').get().n).toBe(0);

    await page.locator('#contact').fill('parent@example.com');
    await submit(page);
    await expect(page.locator('#form-success')).toHaveText('Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.');
    await expect(page.locator('#form-error')).toBeHidden();
    await expect(page.locator('#age')).toHaveValue('');
    await expect(contactMethod).toHaveValue('email');
    const row = env.db.prepare('SELECT * FROM applications').get();
    expect({ ...row }).toMatchObject({ age: 8, area: 'Тестовый район', contact: 'parent@example.com', contact_method: 'email', convenient_time: 'Будни, 18:00–19:00' });
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM applications').get().n).toBe(1);
    expect(jsErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
  } finally {
    await env.close();
  }
});

test('При отказе SQLite нет ложного подтверждения, форма сохраняет данные', async ({ page }) => {
  const env = await fixture();
  try {
    env.db.exec('PRAGMA query_only = ON');
    await page.goto(env.url);
    await fill(page);
    await submit(page);
    await expect(page.locator('#form-error')).toContainText('Не удалось сохранить заявку');
    await expect(page.locator('#form-success')).toBeHidden();
    await expect(page.locator('#age')).toHaveValue('8');
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM applications').get().n).toBe(0);
  } finally {
    await env.close();
  }
});
