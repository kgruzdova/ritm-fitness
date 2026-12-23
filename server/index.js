import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';

const serverDir = dirname(fileURLToPath(import.meta.url));
const root = dirname(serverDir);
try {
  process.loadEnvFile(join(serverDir, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
if (publicOrigin) {
  const url = new URL(publicOrigin);
  if (url.protocol !== 'https:' || url.origin !== publicOrigin) throw new Error('PUBLIC_ORIGIN must be an HTTPS origin');
}
const localOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
const adminLogin = process.env.ADMIN_LOGIN ?? '';
const adminPassword = process.env.ADMIN_PASSWORD ?? '';
const sessionSecret = process.env.SESSION_SECRET ?? '';
const adminEnabled = Boolean(adminLogin.trim() && adminPassword.trim() && sessionSecret.trim().length >= 32);
const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const telegramChatId = process.env.TELEGRAM_CHAT_ID?.trim();
const telegramEnabled = Boolean(telegramBotToken && /^-?[1-9]\d*$/.test(telegramChatId ?? ''));
if (!telegramEnabled && (telegramBotToken || telegramChatId)) {
  console.warn('RITM: для уведомлений Telegram нужны токен бота и числовой ID чата.');
}
const notificationDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short'
});
const loginGeneration = randomUUID();
const cookieName = 'ritm.admin';
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: Boolean(publicOrigin), path: '/' };
const sessionLifetime = 8 * 60 * 60_000;
const dataDir = join(serverDir, 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(process.env.RITM_DB_PATH || join(dataDir, 'ritm.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY, received_at TEXT NOT NULL, source TEXT NOT NULL, payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS leads_received_at ON leads(received_at DESC);
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_attempts (
    bucket TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, count INTEGER NOT NULL
  );
`);
db.exec('BEGIN IMMEDIATE');
try {
  const columns = new Set(db.prepare('PRAGMA table_info(leads)').all().map(column => column.name));
  const additions = {
    status: "TEXT NOT NULL DEFAULT 'new'",
    deleted_at: 'TEXT',
    edited_payload: 'TEXT',
    revision: 'INTEGER NOT NULL DEFAULT 0'
  };
  for (const [name, definition] of Object.entries(additions)) {
    if (!columns.has(name)) db.exec(`ALTER TABLE leads ADD COLUMN ${name} ${definition}`);
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  db.close();
  throw error;
}

class SqliteSessionStore extends session.Store {
  get(id, callback) {
    let data;
    try {
      const row = db.prepare('SELECT data FROM sessions WHERE id = ? AND expires_at > ?').get(id, Date.now());
      data = row ? JSON.parse(row.data) : null;
    } catch (error) {
      return callback(error);
    }
    callback(null, data);
  }

  set(id, data, callback) {
    try {
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      db.prepare('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)').run(id, data.expiresAt, JSON.stringify(data));
    } catch (error) {
      return callback(error);
    }
    callback();
  }

  destroy(id, callback) {
    try {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    } catch (error) {
      return callback(error);
    }
    callback();
  }
}

const app = express();
app.disable('x-powered-by');
if (publicOrigin) app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  if (publicOrigin ? origin !== publicOrigin : !localOrigins.has(origin)) return res.sendStatus(403);
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  });
  if (publicOrigin) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

function sameOrigin(req, res, next) {
  if (req.get('origin') !== `${req.protocol}://${req.get('host')}`) return res.sendStatus(403);
  next();
}

const formats = new Map([
  ['personal', 'Персональные тренировки'], ['group', 'Групповые занятия'],
  ['beginner', 'Старт для новичков'], ['consultation', 'Консультация тренера'],
  ['first', 'Первое групповое'], ['help', 'Помогите определиться']
]);
const contactMethods = new Map([
  ['telegram', 'Telegram'], ['max', 'MAX'], ['whatsapp', 'WhatsApp'],
  ['email', 'Почта'], ['phone', 'Звонок']
]);
const leadStatuses = new Set(['new', 'in_progress', 'confirmed', 'completed', 'cancelled']);
const schedule = {
  mon: { name: 'Групповая тренировка', day: 'Понедельник', time: '08:00' },
  wed: { name: 'Функциональный тренинг', day: 'Среда', time: '10:00' },
  fri: { name: 'Силовая тренировка', day: 'Пятница', time: '19:00' }
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateLeadFields(body) {
  const { name, phone, format, contactMethod, email } = body ?? {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 70 || !/\p{L}/u.test(name)) return null;
  if (typeof phone !== 'string' || phone.length > 30 || !/^[+\d\s().-]+$/.test(phone) || !/^[78]\d{10}$/.test(phone.replace(/\D/g, ''))) return null;
  if (!formats.has(format) || !contactMethods.has(contactMethod)) return null;
  if (contactMethod === 'email') {
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  } else if (email !== undefined) return null;
  return {
    name: name.trim(), phone: phone.trim(), format, contactMethod,
    ...(contactMethod === 'email' ? { email: email.trim() } : {})
  };
}

function validateLead(body) {
  const data = validateLeadFields(body);
  const { consent, sessionDay } = body ?? {};
  if (!data || consent !== true) return null;
  if (sessionDay !== undefined && (data.format !== 'group' || typeof sessionDay !== 'string' || !Object.hasOwn(schedule, sessionDay))) return null;
  // Preserve the original payload order used to compare retries.
  const { email, ...fields } = data;
  return {
    ...fields, consent,
    ...(email === undefined ? {} : { email }),
    ...(sessionDay === undefined ? {} : { session: schedule[sessionDay] })
  };
}

async function notifyTelegram(id, receivedAt, lead) {
  if (!telegramEnabled) return;
  const { name, phone, contactMethod, email, format, session: training } = lead;
  const safe = value => String(value).replace(/[&<>]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;'
  })[character]);
  const lines = [
    '🔔 <b>Новая заявка</b>',
    '━━━━━━━━━━━━━━',
    `👤 <b>${safe(name.replace(/\s+/gu, ' '))}</b>`,
    `📞 ${safe(phone.replace(/\s+/gu, ' '))}`,
    `💬 Способ связи: ${safe(contactMethods.get(contactMethod))}`
  ];
  if (email) lines.push(`✉️ ${safe(email)}`);
  lines.push('', '🏋️ <b>ЗАПИСЬ</b>', `🎯 Формат: ${safe(formats.get(format))}`);
  if (training) lines.push(`📅 Занятие: ${safe(`${training.name} · ${training.day}, ${training.time}`)}`);
  lines.push('', `🕒 ${safe(notificationDate.format(receivedAt))} МСК`, `🔖 <code>${safe(id)}</code>`);

  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramChatId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true }
      }),
      signal: AbortSignal.timeout(5000)
    });
    const result = await response.json();
    if (!response.ok || result?.ok !== true) throw new Error('Telegram rejected the message');
  } catch {
    console.warn('RITM: не удалось отправить уведомление о заявке %s в Telegram.', id);
  }
}

app.use('/api/leads', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.post('/api/leads', sameOrigin, express.json({ limit: '8kb' }), (req, res) => {
  const data = validateLead(req.body);
  const id = req.body?.requestId;
  if (!data || typeof id !== 'string' || !uuidPattern.test(id)) return res.status(400).json({ error: 'Проверьте поля формы.' });
  const payload = JSON.stringify(data);
  const insert = db.prepare('INSERT INTO leads (id, received_at, source, payload) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
  const receivedAt = new Date();
  if (!insert.run(id, receivedAt.toISOString(), 'signup', payload).changes) {
    const previous = db.prepare('SELECT payload FROM leads WHERE id = ?').get(id);
    if (previous.payload !== payload) return res.status(409).json({ error: 'Повторите отправку с обновлёнными данными.' });
    return res.json({ id });
  }
  res.status(201).json({ id });
  void notifyTelegram(id, receivedAt, data);
});

const adminPaths = ['/admin', '/api/admin'];
app.use(adminPaths, (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  next();
});
if (adminEnabled) {
  app.use(adminPaths, session({
    name: cookieName,
    secret: sessionSecret,
    store: new SqliteSessionStore(),
    cookie: { ...cookieOptions, maxAge: sessionLifetime },
    saveUninitialized: false,
    resave: false
  }));
}

function isAdmin(req) {
  return adminEnabled && req.session.generation === loginGeneration && req.session.expiresAt > Date.now();
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(401).json({ error: 'Войдите в административную панель.' });
  next();
}

function loginPage(res, status = 200, message = '') {
  res.status(status).type('html').send(`<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Вход · RITM</title><link rel="stylesheet" href="/admin.css">
<main class="login-card"><img class="brand" src="/assets/logo/ritm-logo.svg" alt="RITM" width="394" height="88"><h1>Вход в админку</h1>
${message ? `<p role="alert">${message}</p>` : ''}
<form method="post" action="/admin/login">
  <label>Логин<input name="login" autocomplete="username" maxlength="120" required ${adminEnabled ? '' : 'disabled'}></label>
  <label>Пароль<input type="password" name="password" autocomplete="current-password" maxlength="512" required ${adminEnabled ? '' : 'disabled'}></label>
  <button type="submit" ${adminEnabled ? '' : 'disabled'}>Войти</button>
</form></main></html>`);
}

app.get('/admin', (req, res) => {
  if (!adminEnabled) return loginPage(res, 503, 'Вход недоступен. Заполните настройки сервера.');
  if (!isAdmin(req)) return loginPage(res);
  res.sendFile(join(serverDir, 'admin.html'));
});

const attemptWindow = 15 * 60_000;
function loginLimited(ip) {
  const now = Date.now();
  db.prepare('DELETE FROM login_attempts WHERE expires_at <= ?').run(now);
  const select = db.prepare('SELECT count, expires_at FROM login_attempts WHERE bucket = ?');
  const limits = [[`ip:${ip}`, 5], ['global', 30]];
  return Math.max(0, ...limits.map(([bucket, limit]) => {
    const row = select.get(bucket);
    return row?.count >= limit ? Math.ceil((row.expires_at - now) / 1000) : 0;
  }));
}

function recordFailedLogin(ip) {
  const add = db.prepare('INSERT INTO login_attempts VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET count = count + 1');
  const expiresAt = Date.now() + attemptWindow;
  add.run(`ip:${ip}`, expiresAt);
  add.run('global', expiresAt);
}

function credentialsMatch(value, expected) {
  return timingSafeEqual(
    createHash('sha256').update(value).digest(),
    createHash('sha256').update(expected).digest()
  );
}

app.post('/admin/login', sameOrigin, express.urlencoded({ extended: false, limit: '8kb' }), (req, res, next) => {
  if (!adminEnabled) return loginPage(res, 503, 'Вход недоступен. Заполните настройки сервера.');
  const retryAfter = loginLimited(req.ip);
  if (retryAfter) {
    res.set('Retry-After', String(retryAfter));
    return loginPage(res, 429, 'Слишком много попыток входа. Попробуйте позже.');
  }
  const { login, password } = req.body ?? {};
  const loginOK = typeof login === 'string' && login.length <= 120 && credentialsMatch(login, adminLogin);
  const passwordOK = typeof password === 'string' && password.length <= 512 && credentialsMatch(password, adminPassword);
  if (!loginOK || !passwordOK) {
    recordFailedLogin(req.ip);
    return loginPage(res, 401, 'Неверный логин или пароль.');
  }
  db.prepare('DELETE FROM login_attempts WHERE bucket = ?').run(`ip:${req.ip}`);
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.generation = loginGeneration;
    req.session.expiresAt = Date.now() + sessionLifetime;
    req.session.save(error => error ? next(error) : res.redirect(303, '/admin'));
  });
});

app.post('/admin/logout', sameOrigin, requireAdmin, (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie(cookieName, cookieOptions);
    res.redirect(303, '/admin');
  });
});

app.use('/api/admin', requireAdmin);

const moscowClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
});
const moscowOffset = new Intl.DateTimeFormat('en', {
  timeZone: 'Europe/Moscow', timeZoneName: 'longOffset'
});
const dateOnly = date => date.toISOString().slice(0, 10);

function utcMoscowMidnight(date) {
  const zone = moscowOffset.formatToParts(date).find(part => part.type === 'timeZoneName').value;
  return new Date(`${dateOnly(date)}T00:00:00${zone === 'GMT' ? 'Z' : zone.slice(3)}`).toISOString();
}

function statsRange(period, offset, now = new Date()) {
  const parts = Object.fromEntries(moscowClock.formatToParts(now).map(part => [part.type, part.value]));
  const today = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  if (period === 'week') {
    today.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7 - offset * 7);
    const end = new Date(today);
    end.setUTCDate(end.getUTCDate() + 7);
    return [today, end];
  }
  if (period === 'month') {
    return [new Date(Date.UTC(year, month - offset, 1)), new Date(Date.UTC(year, month - offset + 1, 1))];
  }
  return [new Date(Date.UTC(year - offset, 0, 1)), new Date(Date.UTC(year - offset + 1, 0, 1))];
}

app.get('/api/admin/lead-stats', (req, res) => {
  const period = req.query.period ?? 'all';
  const offset = Number(req.query.offset ?? 0);
  if (!['all', 'week', 'month', 'year'].includes(period) ||
      !Number.isInteger(offset) || offset < 0 || offset > 999 ||
      (period === 'all' && offset !== 0)) return res.sendStatus(400);
  const range = period === 'all' ? null : statsRange(period, offset);
  const counts = db.prepare(`
    SELECT json_extract(coalesce(edited_payload, payload), '$.format') AS format, count(*) AS count
    FROM leads
    WHERE deleted_at IS NULL
    ${range ? 'AND received_at >= ? AND received_at < ?' : ''}
    GROUP BY json_extract(coalesce(edited_payload, payload), '$.format')
  `).all(...(range ? range.map(utcMoscowMidnight) : []));
  const formatCounts = Object.fromEntries([...formats.keys()].map(format => [format, 0]));
  let unspecifiedCount = 0;
  let periodTotal = 0;
  for (const row of counts) {
    if (Object.hasOwn(formatCounts, row.format)) formatCounts[row.format] = row.count;
    else unspecifiedCount += row.count;
    periodTotal += row.count;
  }
  const total = range ? db.prepare('SELECT count(*) AS total FROM leads WHERE deleted_at IS NULL').get().total : periodTotal;
  res.json({ total, periodTotal, formatCounts, unspecifiedCount, range: range?.map(dateOnly) ?? null });
});

app.get('/api/admin/leads', (req, res) => {
  const page = Number(req.query.page ?? 1);
  const view = req.query.view ?? 'active';
  const status = req.query.status ?? '';
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 ||
      !['active', 'deleted'].includes(view) || (status !== '' && !leadStatuses.has(status))) return res.sendStatus(400);
  const filters = [view === 'deleted' ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'];
  const parameters = [];
  if (status && view === 'active') {
    filters.push('status = ?');
    parameters.push(status);
  }
  const data = 'coalesce(edited_payload, payload)';
  const rows = db.prepare(`
    SELECT id, received_at, source, status, revision, json_extract(${data}, '$.name') AS name,
      json_extract(${data}, '$.phone') AS phone,
      json_extract(${data}, '$.contactMethod') AS contactMethod, json_extract(${data}, '$.format') AS format,
      CASE WHEN json_extract(${data}, '$.contactMethod') = 'email'
        THEN json_extract(${data}, '$.email') END AS email
    FROM leads WHERE ${filters.join(' AND ')}
    ORDER BY received_at DESC, rowid DESC LIMIT 21 OFFSET ?
  `).all(...parameters, (page - 1) * 20);
  res.json({ items: rows.slice(0, 20), hasNext: rows.length > 20 });
});
app.get('/api/admin/leads/:id', (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.sendStatus(404);
  const record = db.prepare(`
    SELECT id, received_at, source, status, deleted_at, revision, coalesce(edited_payload, payload) AS payload
    FROM leads WHERE id = ?
  `).get(req.params.id);
  if (!record) return res.sendStatus(404);
  res.json({ ...record, payload: JSON.parse(record.payload) });
});

app.patch('/api/admin/leads/:id', sameOrigin, express.json({ limit: '8kb' }), (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.sendStatus(404);
  const { action, revision, status, fields } = req.body ?? {};
  if (!Number.isSafeInteger(revision) || revision < 0) {
    return res.status(400).json({ error: 'Не удалось определить версию заявки.' });
  }
  const record = db.prepare('SELECT payload, deleted_at, revision FROM leads WHERE id = ?').get(id);
  if (!record) return res.status(404).json({ error: 'Заявка не найдена.' });
  if (revision !== record.revision || Boolean(record.deleted_at) !== (action === 'restore')) {
    return res.status(409).json({ error: 'Заявка уже изменилась. Обновите её и повторите действие.' });
  }
  let column;
  let value;
  switch (action) {
    case 'status':
      if (!leadStatuses.has(status)) return res.status(400).json({ error: 'Выберите допустимый статус.' });
      column = 'status';
      value = status;
      break;
    case 'edit': {
      const data = validateLeadFields(fields);
      if (!data) return res.status(400).json({ error: 'Проверьте имя, телефон, формат и выбранный способ связи.' });
      const original = JSON.parse(record.payload);
      // Original consent and the requested session are immutable.
      if (original.consent !== undefined) data.consent = original.consent;
      if (original.session !== undefined) data.session = original.session;
      column = 'edited_payload';
      value = JSON.stringify(data);
      break;
    }
    case 'trash':
    case 'restore':
      column = 'deleted_at';
      value = action === 'trash' ? new Date().toISOString() : null;
      break;
    default:
      return res.status(400).json({ error: 'Неизвестное действие.' });
  }
  const result = db.prepare(`UPDATE leads SET ${column} = ?, revision = revision + 1 WHERE id = ? AND revision = ?`).run(value, id, revision);
  if (!result.changes) return res.status(409).json({ error: 'Заявка уже изменилась. Обновите её и повторите действие.' });
  res.json({ revision: revision + 1 });
});

app.get('/admin/app.js', requireAdmin, (req, res) => res.sendFile(join(serverDir, 'admin.js')));
app.get('/admin.css', (req, res) => res.sendFile(join(serverDir, 'admin.css')));
app.get('/', (req, res) => res.sendFile(join(root, 'index.html')));
for (const name of ['index.html', 'styles.css', 'script.js']) {
  app.get(`/${name}`, (req, res) => res.sendFile(join(root, name)));
}

// Serve only visitor assets, without sources, archives or the server directory.
const publicAssets = /^(?:favicon\.(?:svg|ico)|signup-still-life\.jpg|logo\/ritm-logo\.svg|photos-v2\/(?:hero|personal|group|beginner|consultation|studio|anna|maxim|elena|review-maria|review-alexey)\.jpg|photos-v2\/(?:anna|maxim|elena)-denoised\.png|messengers\/(?:telegram|max|whatsapp|mail|phone|map-pin|calendar-days)\.svg)$/;
app.use('/assets', (req, res) => {
  const name = req.path.slice(1);
  if (!['GET', 'HEAD'].includes(req.method) || !publicAssets.test(name)) return res.sendStatus(404);
  res.sendFile(join(root, 'assets', name));
});
app.use((req, res) => res.sendStatus(404));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status === 400 || error.status === 413 || error.status === 404 ? error.status : 500;
  if (status === 500) console.error('RITM: ошибка серверной операции.');
  res.status(status).json({ error: status === 500 ? 'Ошибка сервера. Попробуйте позже.' : 'Не удалось обработать запрос.' });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`RITM: http://127.0.0.1:${port}`);
});
