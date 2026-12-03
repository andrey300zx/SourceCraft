import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { applicationSchema, fieldErrors } from './validation.js';
import { saveApplication } from './db.js';

const MAX_BODY = 16 * 1024;
const successMessage = 'Заявка принята. Подберём варианты вручную и свяжемся с вами указанным способом.';
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/form.js', ['form.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);
const escapeHtml = (value) => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  // Не прекращаем чтение посередине, чтобы клиент мог получить понятный ответ 413.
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

export function createApp({ db, city = '[городе]', logger = console }) {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const pathname = (req.url ?? '/').split('?')[0];

    try {
      if (req.method === 'POST' && pathname === '/api/applications') {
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

        // Подтверждение отдаётся только после завершённой записи в SQLite.
        const id = saveApplication(db, parsed.data);
        return sendJson(res, 201, { id, message: successMessage });
      }

      if (pathname === '/api/applications') {
        res.setHeader('Allow', 'POST');
        return sendJson(res, 405, { message: 'Для отправки заявки используйте POST.' });
      }
      const asset = assets.get(pathname);
      if (asset && ['GET', 'HEAD'].includes(req.method)) {
        let content = await readFile(new URL('../public/' + asset[0], import.meta.url), 'utf8');
        if (pathname === '/') {
          content = content.replace('{{CITY_LOCATIVE}}', () => escapeHtml(city));
        }
        res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : content);
      }
      return sendJson(res, 404, { message: 'Страница не найдена.' });
    } catch {
      // Не выводим контактные данные или тело запроса в журнал.
      logger.error('Ошибка обработки запроса.');
      if (!res.headersSent) return sendJson(res, 500, { message: 'Не удалось сохранить заявку. Попробуйте ещё раз.' });
      res.end();
    }
  });
}
