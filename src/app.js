import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node';
import { applicationSchema, fieldErrors } from './validation.js';
import { saveApplication, getApplicationPage } from './db.js';

const MAX_BODY = 16 * 1024;
const successMessage = 'Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.';
const assets = new Map([
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/form.js', ['form.js', 'text/javascript; charset=utf-8']],
  ['/auth-ui.js', ['auth-ui.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);
const authRoutes = new Set([
  'POST /api/auth/sign-in/email',
  'POST /api/auth/sign-out',
  'GET /api/auth/get-session',
]);
const methodLabels = { email: 'Электронная почта', phone: 'Телефон', telegram: 'Telegram' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) return { error: 413, message: 'Заявка слишком большая.' };
  try {
    return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { error: 400, message: 'Не удалось прочитать данные заявки. Проверьте форму.' };
  }
}

function navigation(user) {
  if (!user) return '<nav class="header-actions" aria-label="Навигация"><a class="header-link" href="/login">Войти</a><a class="header-link" href="#application">Оставить заявку →</a></nav>';
  const listLabel = user.role === 'staff' ? 'Входящие заявки' : 'Мои заявки';
  return `<nav class="header-actions" aria-label="Навигация"><a class="header-link" href="/applications">${listLabel}</a><button class="header-link logout-button" type="button" data-signout>Выйти</button></nav>`;
}
function innerNavigation(user) {
  if (!user) return '<nav class="header-actions" aria-label="Навигация"><a class="header-link" href="/">На главную</a></nav>';
  return `<nav class="header-actions" aria-label="Навигация"><a class="header-link" href="/">На главную</a><button class="header-link logout-button" type="button" data-signout>Выйти</button></nav>`;
}

function applicationPrompt(user) {
  if (!user) return '<div class="auth-prompt"><strong>Войдите, чтобы оставить заявку</strong><p>Мы привяжем её к вашей учётной записи, и вы сможете посмотреть свои заявки.</p><a href="/login" class="button primary">Войти →</a></div>';
  if (user.role === 'staff') return '<div class="auth-prompt"><strong>Вы вошли как сотрудник</strong><p>Заявки создаёт родитель. Вам доступен список всех входящих.</p><a href="/applications" class="button primary">Входящие заявки →</a></div>';
  return '';
}

function applicationCards(rows, staff) {
  if (!rows.length) return `<div class="empty-state"><h2>${staff ? 'Входящих заявок пока нет' : 'У вас пока нет заявок'}</h2><p>${staff ? 'Здесь появятся заявки, отправленные родителями.' : 'Оставьте заявку на лендинге, и она появится в этом списке.'}</p>${staff ? '' : '<a class="button primary" href="/#application">Оставить заявку на подбор →</a>'}</div>`;
  return rows.map(row => {
    const field = (label, value) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`;
    return `<article class="application-card"><div class="application-title"><h2>Заявка №${escapeHtml(row.id)}</h2></div><dl class="application-fields">${staff ? field('Владелец', row.owner_email) : ''}${field('Возраст ребёнка', row.age + ' лет')}${field('Район или школа', row.area)}${field('Удобное время', row.convenient_time)}${field('Способ связи', methodLabels[row.contact_method] ?? row.contact_method)}${field('Контакт для связи', row.contact)}</dl></article>`;
  }).join('');
}

function paginationControls({ page, totalPages }, top = false) {
  if (totalPages <= 1) return '';
  // Не строим ссылку на каждую страницу при длинном списке: показываем края и окно вокруг текущей.
  const numbers = [...new Set([1, totalPages, ...Array.from({ length: 5 }, (_, i) => page - 2 + i)
    .filter(number => number > 0 && number <= totalPages)])].sort((a, b) => a - b);
  const link = (number, label, ariaLabel) => `<a class="pagination-link" href="/applications?page=${number}" aria-label="${ariaLabel}">${label}</a>`;
  const disabled = label => `<span class="pagination-link pagination-disabled" aria-disabled="true">${label}</span>`;
  const items = numbers.map((number, index) => {
    const gap = index > 0 && number - numbers[index - 1] > 1
      ? '<span class="pagination-gap" aria-hidden="true">…</span>' : '';
    const item = number === page
      ? `<span class="pagination-link pagination-current" aria-current="page" aria-label="Страница ${number}">${number}</span>`
      : link(number, number, `Страница ${number}`);
    return gap + item;
  }).join('');
  const previous = page > 1 ? link(page - 1, '← Предыдущая', 'Предыдущая страница') : disabled('← Предыдущая');
  const next = page < totalPages ? link(page + 1, 'Следующая →', 'Следующая страница') : disabled('Следующая →');
  return `<nav class="pagination${top ? ' pagination-top' : ''}" aria-label="Страницы заявок ${top ? 'вверху' : 'внизу'}">${previous}<div class="pagination-numbers">${items}</div>${next}</nav>`;
}

async function renderPage(res, req, filename, variables = {}) {
  const template = await readFile(new URL('../public/' + filename, import.meta.url), 'utf8');
  const content = template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => Object.hasOwn(variables, key) ? variables[key] : match);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : content);
}
function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  return res.end();
}

export function createRequestHandler({ db, auth, baseURL, city = '[городе]', logger = console }) {
  const origin = new URL(baseURL).origin;
  const host = new URL(baseURL).host;
  const authHandler = toNodeHandler(auth);
  const sessionUser = async req => (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))?.user ?? null;
  const canRead = user => user?.role === 'parent' || user?.role === 'staff';

  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const pathname = (req.url ?? '/').split('?')[0];

    try {
      // Локальная учебная система: не допускаем подмены Host и POST с другого origin.
      if (req.headers.host !== host) return sendJson(res, 400, { message: 'Некорректный адрес приложения.' });
      if (req.method === 'POST' && req.headers.origin && req.headers.origin !== origin) {
        req.resume();
        return sendJson(res, 403, { message: 'Запрос с другого сайта запрещён.' });
      }

      if (pathname.startsWith('/api/auth/')) {
        if (!authRoutes.has(`${req.method} ${pathname}`)) {
          req.resume();
          return sendJson(res, 404, { message: 'Этот способ доступа не предусмотрен.' });
        }
        // Сам HTTP-ответ, установка и удаление cookie полностью управляются Better Auth.
        res.setHeader('Cache-Control', 'no-store');
        return await authHandler(req, res);
      }

      if (pathname === '/api/applications') {
        if (!['GET', 'POST'].includes(req.method)) {
          res.setHeader('Allow', 'GET, POST');
          return sendJson(res, 405, { message: 'Недопустимый метод.' });
        }
        const user = await sessionUser(req);
        if (!user) {
          req.resume();
          return sendJson(res, 401, { message: 'Войдите в учётную запись, чтобы продолжить.' });
        }
        if (!canRead(user)) {
          req.resume();
          return sendJson(res, 403, { message: 'Доступ запрещён.' });
        }
        if (req.method === 'GET') {
          // Фильтр выбирается исключительно по серверной сессии. Параметры URL не влияют на владельца.
          const page = new URL(req.url, origin).searchParams.get('page');
          return sendJson(res, 200, getApplicationPage(db, user, page));
        }
        if (user.role !== 'parent') {
          req.resume();
          return sendJson(res, 403, { message: 'Заявку может отправить только родитель.' });
        }
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          req.resume();
          return sendJson(res, 415, { message: 'Отправьте заявку в формате JSON.' });
        }
        const body = await readJson(req);
        if (body.error) return sendJson(res, body.error, { message: body.message });
        const parsed = applicationSchema.safeParse(body.data);
        if (!parsed.success) {
          return sendJson(res, 400, { message: 'Проверьте заполнение заявки.', errors: fieldErrors(parsed.error) });
        }
        const id = saveApplication(db, parsed.data, user.id);
        return sendJson(res, 201, { id, message: successMessage });
      }

      if (['GET', 'HEAD'].includes(req.method)) {
        if (pathname === '/') {
          const user = await sessionUser(req);
          return renderPage(res, req, 'index.html', {
            CITY_LOCATIVE: escapeHtml(city),
            AUTH_NAV: navigation(user),
            AUTH_PROMPT: applicationPrompt(user),
            FORM_DISABLED: user?.role === 'parent' ? '' : 'disabled',
          });
        }
        if (pathname === '/login') {
          const user = await sessionUser(req);
          if (canRead(user)) return redirect(res, user.role === 'staff' ? '/applications' : '/#application');
          return renderPage(res, req, 'login.html', { AUTH_NAV: innerNavigation(null) });
        }
        if (pathname === '/applications') {
          const user = await sessionUser(req);
          const requestedPage = new URL(req.url, origin).searchParams.get('page');
          if (!user) {
            // Сохраняем только номер: адрес, next, роль и владелец не задаются клиентом.
            const number = Number(requestedPage);
            const validPage = Number.isSafeInteger(number) && number > 0 && String(number) === requestedPage;
            const suffix = validPage ? '&page=' + requestedPage : '';
            return redirect(res, '/login?next=applications' + suffix);
          }
          if (!canRead(user)) return sendJson(res, 403, { message: 'Доступ запрещён.' });
          const staff = user.role === 'staff';
          const { applications: rows, pagination } = getApplicationPage(db, user, requestedPage);
          return renderPage(res, req, 'applications.html', {
            AUTH_NAV: innerNavigation(user),
            PAGE_TITLE: staff ? 'Входящие заявки' : 'Мои заявки',
            PAGE_LEAD: staff ? 'Все заявки, которые родители отправили через лендинг.' : 'Здесь только заявки, которые вы оставили через лендинг.',
            ROLE_LABEL: staff ? 'Сотрудник' : 'Родитель',
            LIST_COUNT: String(pagination.total),
            LIST_RANGE: pagination.total ? `Показано ${pagination.from}–${pagination.to} из ${pagination.total}` : 'Заявок нет',
            PAGE_INDICATOR: `Страница ${pagination.page} из ${pagination.totalPages}`,
            LIST_ITEMS: applicationCards(rows, staff),
            PAGINATION_TOP: paginationControls(pagination, true),
            PAGINATION: paginationControls(pagination),
            NEW_APPLICATION: staff ? '' : '<a class="button primary" href="/#application">Новая заявка →</a>',
          });
        }
        const asset = assets.get(pathname);
        if (asset) {
          const content = await readFile(new URL('../public/' + asset[0], import.meta.url), 'utf8');
          res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' });
          return res.end(req.method === 'HEAD' ? undefined : content);
        }
      }
      return sendJson(res, 404, { message: 'Страница не найдена.' });
    } catch {
      logger.error('Ошибка обработки запроса.');
      if (!res.headersSent) {
        const message = req.method === 'POST' && pathname === '/api/applications'
          ? 'Не удалось сохранить заявку. Попробуйте ещё раз.'
          : 'Не удалось выполнить запрос. Попробуйте ещё раз.';
        return sendJson(res, 500, { message });
      }
      if (!res.writableEnded) res.end();
    }
  };
}

export function createApp(options) {
  return createServer(createRequestHandler(options));
}
