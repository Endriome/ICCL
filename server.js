'use strict';
/* Impossible Cube Challenges List - server
   Settings (Render > Environment):
     DATABASE_URL      required  Neon connection string
     ADMIN_SETUP_CODE  optional  if set, this code is needed to register the hcv account
     TIME_ZONE         optional  decides when a new day starts (default America/New_York) */
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const express = require('express');
const { Pool, types } = require('pg');

types.setTypeParser(1082, v => v);          // DATE stays "YYYY-MM-DD"
types.setTypeParser(1700, v => Number(v));  // NUMERIC becomes a number

const ADMIN_NAME = 'hcv';
const SETUP_CODE = (process.env.ADMIN_SETUP_CODE || '').trim();
const TIME_ZONE = process.env.TIME_ZONE || 'America/New_York';
const SESSION_DAYS = 60;
const MAX_PENDING = 15;
const scrypt = promisify(crypto.scrypt);

/* ---------- Database ---------- */
function makePool() {
  // Accepts the plain string or Neon's "psql '...'" command pasted by mistake.
  const found = (process.env.DATABASE_URL || '').match(/postgres(?:ql)?:\/\/[^\s'"]+/);
  if (!found) return null;
  const url = new URL(found[0]);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  url.searchParams.delete('sslmode');
  url.searchParams.delete('channel_binding');
  const p = new Pool({
    connectionString: url.toString(), ssl: local ? false : { rejectUnauthorized: true },
    max: 8, idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000
  });
  p.on('error', e => console.error('Idle database connection closed:', e.message));
  return p;
}
const pool = makePool();

// Every table starts with icl_ so this can share a Neon database with another site.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS icl_users (
  id SERIAL PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  banned BOOLEAN NOT NULL DEFAULT FALSE, ban_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS icl_sessions (
  token_hash TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES icl_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS icl_levels (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, creator TEXT NOT NULL, gd_id TEXT NOT NULL,
  showcase TEXT NOT NULL, rate NUMERIC NOT NULL, unit TEXT NOT NULL, version TEXT NOT NULL,
  points NUMERIC NOT NULL, date_added DATE NOT NULL, removed_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS icl_level_versions (
  level_id INT NOT NULL REFERENCES icl_levels(id) ON DELETE CASCADE,
  effective DATE NOT NULL, data JSONB NOT NULL, PRIMARY KEY (level_id, effective));
CREATE TABLE IF NOT EXISTS icl_records (
  id SERIAL PRIMARY KEY, level_id INT NOT NULL REFERENCES icl_levels(id) ON DELETE CASCADE,
  holder TEXT NOT NULL, holder_key TEXT NOT NULL, percent NUMERIC NOT NULL,
  video TEXT NOT NULL DEFAULT '', achieved DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS icl_records_level ON icl_records(level_id);
CREATE TABLE IF NOT EXISTS icl_submissions (
  id SERIAL PRIMARY KEY, kind TEXT NOT NULL, data JSONB NOT NULL,
  level_id INT REFERENCES icl_levels(id) ON DELETE SET NULL,
  user_id INT NOT NULL REFERENCES icl_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', note TEXT NOT NULL DEFAULT '',
  reviewer TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS icl_submissions_status ON icl_submissions(status);
CREATE TABLE IF NOT EXISTS icl_rules (
  id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, position INT NOT NULL);
CREATE TABLE IF NOT EXISTS icl_links (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, image_url TEXT NOT NULL DEFAULT '',
  image_data BYTEA, image_type TEXT, image_rev INT NOT NULL DEFAULT 0, position INT NOT NULL);
CREATE TABLE IF NOT EXISTS icl_log (
  id SERIAL PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());`;

let ready = null;
function ensureDb() {
  if (!pool) return Promise.reject(new HttpError(503, 'The database is not connected yet. Add DATABASE_URL in Render under Environment.'));
  if (!ready) {
    ready = pool.query(SCHEMA).catch(e => {
      ready = null;
      console.error('Could not reach the database:', e.message);
      throw new HttpError(503, 'The site could not reach its database. Check DATABASE_URL in Render, then try again.');
    });
  }
  return ready;
}
const q = async (text, params) => (await pool.query(text, params)).rows;
async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(async (t, p) => (await c.query(t, p)).rows);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

/* ---------- Input checking ---------- */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => { throw new HttpError(400, m); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

function text(v, label, max, optional) {
  const s = String(v ?? '').trim();
  if (!s && !optional) bad(`${label} is required.`);
  if (s.length > max) bad(`${label} can be at most ${max} characters.`);
  return s;
}
function number(v, label, min, max) {
  const s = String(v ?? '').replace(/[,\s%]/g, '');
  const n = Number(s);
  if (!s || !Number.isFinite(n)) bad(`${label} needs to be a number.`);
  if (n < min || n > max) bad(`${label} must be between ${min} and ${max}.`);
  return n;
}
function date(v, label, slackDays = 0) {
  const s = String(v ?? '').trim().slice(0, 10);
  const d = new Date(s + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d) || d.toISOString().slice(0, 10) !== s) bad(`${label} needs to be a real date.`);
  const limit = new Date(today() + 'T00:00:00Z');
  limit.setUTCDate(limit.getUTCDate() + slackDays);
  if (d > limit) bad(`${label} can't be in the future.`);
  if (s < '2013-01-01') bad(`${label} can't be before 2013, when Geometry Dash came out.`);
  return s;
}
function link(v, label, optional) {
  let s = text(v, label, 600, optional);
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { bad(`${label} doesn't look like a working link.`); }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) bad(`${label} doesn't look like a working link.`);
  return u.toString();
}
function youtubeId(url) {
  try {
    const u = new URL(url), host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const p = u.pathname.split('/');
      id = p[1] === 'watch' ? u.searchParams.get('v') : ['shorts', 'embed', 'live', 'v'].includes(p[1]) ? p[2] : null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}
function levelFields(b) {
  const f = {
    name: text(b.name, 'Level name', 80),
    creator: text(b.creator, 'Creator', 80),
    gd_id: text(b.gd_id, 'Level ID', 20).replace(/[\s,#]/g, ''),
    showcase: link(b.showcase, 'Showcase link'),
    rate: number(b.rate, 'Required TPS or FPS', 1, 1000000),
    unit: String(b.unit || '').toUpperCase(),
    version: text(b.version, 'Version created in', 20),
    date_added: date(b.date_added, 'Date added')
  };
  if (!/^\d+$/.test(f.gd_id)) bad('Level ID should only contain numbers.');
  if (!youtubeId(f.showcase)) bad('The showcase needs to be a YouTube video link, because its thumbnail is used on the card.');
  if (!['TPS', 'FPS'].includes(f.unit)) bad('Choose whether the number is TPS or FPS.');
  return f;
}
// WR may be left empty or written as N/A. Returns null when there is no record.
function recordFields(b, fallbackDate) {
  const raw = String(b.wr ?? '').trim();
  if (!raw || /^(n\s*\/?\s*a|none|-)$/i.test(raw)) {
    return null;
  }
  const percent = number(raw, 'WR', 0, 100);
  if (percent <= 0) bad('WR must be above 0%, or N/A if there is no record.');
  return {
    percent: round2(percent),
    holder: text(b.wr_holder, 'WR holder', 60),
    video: link(b.wr_video, 'WR video link', true),
    achieved: String(b.wr_date ?? '').trim() ? date(b.wr_date, 'WR date', 1) : fallbackDate
  };
}
const pointsField = v => round2(number(v, 'Points', 0, 1000000));
const idParam = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(404, 'Not found.'); return n; };

/* ---------- Level data ---------- */
const byPlacement = (a, b) => b.points - a.points || (a.date_added < b.date_added ? -1 : a.date_added > b.date_added ? 1 : 0) || a.id - b.id;
const byRecord = (a, b) => b.percent - a.percent || (a.achieved < b.achieved ? -1 : a.achieved > b.achieved ? 1 : 0) || a.id - b.id;
const versionData = f => JSON.stringify({ name: f.name, creator: f.creator, gd_id: f.gd_id, showcase: f.showcase, rate: f.rate, unit: f.unit, version: f.version, points: f.points });

async function loadLevels(asOf) {
  const cols = 'id, name, creator, gd_id, showcase, rate, unit, version, points, date_added';
  const levels = asOf
    ? await q(`SELECT ${cols} FROM icl_levels WHERE date_added <= $1 AND (removed_on IS NULL OR removed_on > $1)`, [asOf])
    : await q(`SELECT ${cols} FROM icl_levels WHERE removed_on IS NULL`);
  const ids = levels.map(l => l.id);
  if (!ids.length) return [];
  const [records, versions] = await Promise.all([
    q(`SELECT id, level_id, holder, percent, video, achieved FROM icl_records
       WHERE level_id = ANY($1) AND ($2::date IS NULL OR achieved <= $2::date)`, [ids, asOf]),
    asOf ? q('SELECT level_id, effective, data FROM icl_level_versions WHERE level_id = ANY($1) ORDER BY effective', [ids]) : []
  ]);
  const byId = new Map(levels.map(l => [l.id, Object.assign(l, { records: [], picked: false })]));
  // The newest version that existed on the date wins; the oldest one covers earlier dates.
  for (const v of versions) {
    const l = byId.get(v.level_id);
    if (!l.picked || v.effective <= asOf) { Object.assign(l, v.data); l.picked = true; }
  }
  for (const r of records) byId.get(r.level_id).records.push(r);
  levels.sort(byPlacement);
  levels.forEach((l, i) => {
    delete l.picked;
    l.rank = i + 1;
    l.youtube = youtubeId(l.showcase);
    l.records.sort(byRecord);
    for (const r of l.records) { delete r.level_id; r.youtube = youtubeId(r.video); }
  });
  return levels;
}
async function standings() {
  const [levels, users] = await Promise.all([loadLevels(null), q('SELECT username, username_key, role, created_at FROM icl_users WHERE NOT banned')]);
  const map = new Map(users.map(u => [u.username_key, { username: u.username, role: u.role, joined: u.created_at, points: 0, wrs: 0, former: 0, beaten: 0, entries: [] }]));
  for (const l of levels) {
    const counted = new Set();
    l.records.forEach((r, i) => {
      const key = r.holder.toLowerCase(), u = map.get(key);
      if (!u || counted.has(key)) return;    // records are sorted, so only a player's best run counts
      counted.add(key);
      const earned = round2(l.points * r.percent / 100);
      u.points += earned;
      if (i === 0) u.wrs++; else u.former++;
      if (r.percent >= 100) u.beaten++;
      u.entries.push({ level_id: l.id, level: l.name, rank: l.rank, worth: l.points, percent: r.percent, earned, current: i === 0, achieved: r.achieved, video: r.video, youtube: r.youtube });
    });
  }
  const all = [...map.values()];
  all.forEach(u => { u.points = round2(u.points); u.entries.sort((a, b) => b.earned - a.earned); });
  const ranked = all.filter(u => u.points > 0).sort((a, b) => b.points - a.points || b.wrs - a.wrs || a.username.localeCompare(b.username));
  ranked.forEach((u, i) => { u.rank = i > 0 && ranked[i - 1].points === u.points ? ranked[i - 1].rank : i + 1; });
  return all;
}
const addRecord = (run, levelId, r) => run(
  'INSERT INTO icl_records (level_id, holder, holder_key, percent, video, achieved) VALUES ($1,$2,$3,$4,$5,$6)',
  [levelId, r.holder, r.holder.toLowerCase(), r.percent, r.video, r.achieved]);
const saveVersion = (run, id, f) => run(
  `INSERT INTO icl_level_versions (level_id, effective, data) VALUES ($1,$2,$3)
   ON CONFLICT (level_id, effective) DO UPDATE SET data = EXCLUDED.data`, [id, today(), versionData(f)]);
const log = (run, actor, action) => run('INSERT INTO icl_log (actor, action) VALUES ($1,$2)', [actor.username, action]);

async function createLevel(run, f, record) {
  await run("SELECT pg_advisory_xact_lock(hashtext('icl_levels_insert'))");
  if ((await run('SELECT 1 FROM icl_levels WHERE gd_id = $1 AND removed_on IS NULL', [f.gd_id])).length) throw new HttpError(409, `A level with ID ${f.gd_id} is already on the list.`);
  const [row] = await run(
    `INSERT INTO icl_levels (name, creator, gd_id, showcase, rate, unit, version, points, date_added)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [f.name, f.creator, f.gd_id, f.showcase, f.rate, f.unit, f.version, f.points, f.date_added]);
  await saveVersion(run, row.id, f);
  if (record) await addRecord(run, row.id, record);
  return row.id;
}
// A run counts when it beat every record that existed on the day it was achieved.
async function checkBeatsRecord(run, levelId, percent, achieved) {
  const [r] = await run('SELECT holder, percent FROM icl_records WHERE level_id=$1 AND achieved <= $2 ORDER BY percent DESC LIMIT 1', [levelId, achieved]);
  if (r && percent <= r.percent) throw new HttpError(409, `That run doesn't beat the record at the time, which was ${r.holder} - ${r.percent}%.`);
}

/* ---------- Accounts ---------- */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + (await scrypt(pw, salt, 64)).toString('hex');
}
async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':').map(x => Buffer.from(x, 'hex'));
  return crypto.timingSafeEqual(await scrypt(pw, salt, 64), hash);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const COOKIE = 'icl_session';
function readCookie(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}
const cookieOptions = req => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });
async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await q("INSERT INTO icl_sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + $3 * interval '1 day')", [sha(token), userId, SESSION_DAYS]);
  q('DELETE FROM icl_sessions WHERE expires_at < now()').catch(() => {});
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_DAYS * 864e5 });
}
const publicUser = u => u && { username: u.username, role: u.role };

const attempts = new Map();
function limit(key, max, minutes) {
  const now = Date.now();
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  let a = attempts.get(key);
  if (!a || a.until < now) attempts.set(key, a = { n: 0, until: now + minutes * 6e4 });
  if (++a.n > max) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
}

/* ---------- App ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',   // YouTube's player needs the site's origin
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https: data: blob:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
  });
  next();
});
app.get('/healthz', (req, res) => res.send('ok'));
for (const [url, file] of [['/', 'index.html'], ['/app.js', 'app.js'], ['/style.css', 'style.css'], ['/favicon.svg', 'favicon.svg'], ['/icon.png', 'icon.png']]) {
  app.get(url, (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, file)));
}

// Goes up after every change. Open pages watch it, without waking the database, to know when to reload.
let rev = Date.now();
const api = express.Router();
api.get('/rev', (req, res) => res.set('Cache-Control', 'no-store').json({ rev }));
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && !req.is('application/json')) throw new HttpError(415, 'Unexpected request type.');
  next();
});
api.use(express.json({ limit: '3mb' }));
api.use(async (req, res, next) => {
  await ensureDb();
  const token = readCookie(req);
  req.user = token ? (await q(
    `SELECT u.* FROM icl_sessions s JOIN icl_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.banned`, [sha(token)]))[0] || null : null;
  next();
});
const done = (res, body = { ok: true }) => { rev++; res.json(body); };
const signedIn = (req, res, next) => { if (!req.user) throw new HttpError(401, 'Log in first.'); next(); };
const staff = (req, res, next) => { if (!req.user) throw new HttpError(401, 'Log in first.'); if (!['mod', 'admin'].includes(req.user.role)) throw new HttpError(403, 'Only staff can do that.'); next(); };
const admin = (req, res, next) => { if (!req.user) throw new HttpError(401, 'Log in first.'); if (req.user.role !== 'admin') throw new HttpError(403, 'Only the admin can do that.'); next(); };

api.get('/boot', async (req, res) => {
  const [r] = await q('SELECT min(date_added) AS first FROM icl_levels');
  const pending = ['mod', 'admin'].includes(req.user?.role) ? (await q("SELECT count(*)::int AS n FROM icl_submissions WHERE status='pending'"))[0].n : 0;
  const staff = await q("SELECT username, role FROM icl_users WHERE role IN ('mod','admin') AND NOT banned ORDER BY role='admin' DESC, username_key");
  res.json({ me: publicUser(req.user), today: today(), first: r.first, setupCode: !!SETUP_CODE, pending, staff, rev });
});

api.post('/register', async (req, res) => {
  limit('reg:' + req.ip, 30, 60);
  let username = text(req.body?.username, 'Username', 20);
  const password = String(req.body?.password ?? '');
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) bad('Usernames are 3 to 20 characters: letters, numbers, dots, dashes and underscores.');
  if (password.length < 8 || password.length > 200) bad('Passwords need at least 8 characters.');
  const key = username.toLowerCase(), isAdmin = key === ADMIN_NAME;
  if (isAdmin) {
    username = ADMIN_NAME;
    if (SETUP_CODE && !crypto.timingSafeEqual(Buffer.from(sha(SETUP_CODE)), Buffer.from(sha(String(req.body?.code ?? '').trim())))) throw new HttpError(403, 'That setup code is not right. It is the ADMIN_SETUP_CODE value in Render.');
  }
  const [u] = await q(`INSERT INTO icl_users (username, username_key, pass_hash, role) VALUES ($1,$2,$3,$4)
    ON CONFLICT (username_key) DO NOTHING RETURNING *`, [username, key, await hashPassword(password), isAdmin ? 'admin' : 'member']);
  if (!u) throw new HttpError(409, 'That username is already taken.');
  await startSession(req, res, u.id);
  done(res, { me: publicUser(u) });
});
api.post('/login', async (req, res) => {
  const key = String(req.body?.username ?? '').trim().toLowerCase();
  limit(`login:${req.ip}:${key.slice(0, 40)}`, 12, 10);
  const [u] = await q('SELECT * FROM icl_users WHERE username_key = $1', [key]);
  const ok = u ? await checkPassword(String(req.body?.password ?? '').slice(0, 200), u.pass_hash) : (await hashPassword('x'), false);
  if (!ok) throw new HttpError(401, 'Wrong username or password.');
  if (u.banned) throw new HttpError(403, 'This account is banned.' + (u.ban_reason ? ' Reason: ' + u.ban_reason : ''));
  attempts.delete(`login:${req.ip}:${key.slice(0, 40)}`);
  await startSession(req, res, u.id);
  res.json({ me: publicUser(u) });
});
api.post('/logout', async (req, res) => {
  const token = readCookie(req);
  if (token) await q('DELETE FROM icl_sessions WHERE token_hash = $1', [sha(token)]);
  res.clearCookie(COOKIE, cookieOptions(req)).json({ ok: true });
});
api.post('/password', signedIn, async (req, res) => {
  limit('pw:' + req.user.id, 10, 10);
  if (!await checkPassword(String(req.body?.current ?? '').slice(0, 200), req.user.pass_hash)) throw new HttpError(403, 'Your current password is not right.');
  const next = String(req.body?.next ?? '');
  if (next.length < 8 || next.length > 200) bad('Passwords need at least 8 characters.');
  await q('UPDATE icl_users SET pass_hash=$1 WHERE id=$2', [await hashPassword(next), req.user.id]);
  await q('DELETE FROM icl_sessions WHERE user_id=$1 AND token_hash<>$2', [req.user.id, sha(readCookie(req))]);
  res.json({ ok: true });
});

/* Levels */
api.get('/levels', async (req, res) => {
  let asOf = null;
  if (req.query.date) { asOf = date(req.query.date, 'That date'); if (asOf === today()) asOf = null; }
  res.json({ levels: await loadLevels(asOf), date: asOf });
});
api.post('/levels', staff, async (req, res) => {
  const f = levelFields(req.body || {}); f.points = pointsField(req.body.points);
  const record = recordFields(req.body, f.date_added);
  const id = await tx(async run => {
    const id = await createLevel(run, f, record);
    await log(run, req.user, `Added the level ${f.name}`);
    return id;
  });
  done(res, { id });
});
api.put('/levels/:id', staff, async (req, res) => {
  const id = idParam(req.params.id), f = levelFields(req.body || {}); f.points = pointsField(req.body.points);
  await tx(async run => {
    if ((await run('SELECT 1 FROM icl_levels WHERE gd_id=$1 AND id<>$2 AND removed_on IS NULL', [f.gd_id, id])).length) throw new HttpError(409, `Another level with ID ${f.gd_id} is already on the list.`);
    const rows = await run(`UPDATE icl_levels SET name=$1, creator=$2, gd_id=$3, showcase=$4, rate=$5, unit=$6, version=$7, points=$8, date_added=$9
      WHERE id=$10 AND removed_on IS NULL RETURNING id`, [f.name, f.creator, f.gd_id, f.showcase, f.rate, f.unit, f.version, f.points, f.date_added, id]);
    if (!rows.length) throw new HttpError(404, 'That level is no longer on the list.');
    await saveVersion(run, id, f);
    await log(run, req.user, `Edited the level ${f.name}`);
  });
  done(res);
});
api.delete('/levels/:id', staff, async (req, res) => {
  const id = idParam(req.params.id), erase = !!req.body?.erase;
  await tx(async run => {
    const [l] = erase
      ? await run('DELETE FROM icl_levels WHERE id=$1 RETURNING name', [id])
      : await run('UPDATE icl_levels SET removed_on=$2 WHERE id=$1 AND removed_on IS NULL RETURNING name', [id, today()]);
    if (!l) throw new HttpError(404, 'That level is no longer on the list.');
    await log(run, req.user, erase ? `Erased the level ${l.name} and its history` : `Removed the level ${l.name}`);
  });
  done(res);
});
api.post('/levels/:id/records', staff, async (req, res) => {
  const id = idParam(req.params.id), r = recordFields(req.body || {}, today());
  if (!r) bad('Enter the percentage for this record.');
  await tx(async run => {
    const [l] = await run('SELECT name FROM icl_levels WHERE id=$1 AND removed_on IS NULL', [id]);
    if (!l) throw new HttpError(404, 'That level is no longer on the list.');
    await addRecord(run, id, r);
    await log(run, req.user, `Added a record on ${l.name}: ${r.holder} - ${r.percent}%`);
  });
  done(res);
});
api.put('/records/:id', staff, async (req, res) => {
  const id = idParam(req.params.id), r = recordFields(req.body || {}, today());
  if (!r) bad('Enter the percentage, or remove the record instead.');
  await tx(async run => {
    const [l] = await run(`UPDATE icl_records r SET holder=$1, holder_key=$2, percent=$3, video=$4, achieved=$5 FROM icl_levels l
      WHERE r.id=$6 AND l.id = r.level_id RETURNING l.name`, [r.holder, r.holder.toLowerCase(), r.percent, r.video, r.achieved, id]);
    if (!l) throw new HttpError(404, 'That record no longer exists.');
    await log(run, req.user, `Edited a record on ${l.name}: ${r.holder} - ${r.percent}%`);
  });
  done(res);
});
api.delete('/records/:id', staff, async (req, res) => {
  await tx(async run => {
    const [r] = await run('DELETE FROM icl_records r USING icl_levels l WHERE r.id=$1 AND l.id=r.level_id RETURNING r.holder, r.percent, l.name', [idParam(req.params.id)]);
    if (!r) throw new HttpError(404, 'That record no longer exists.');
    await log(run, req.user, `Removed a record on ${r.name}: ${r.holder} - ${r.percent}%`);
  });
  done(res);
});

/* Leaderboard */
api.get('/leaderboard', async (req, res) => {
  const all = (await standings()).filter(u => u.rank).sort((a, b) => a.rank - b.rank);
  res.json({ players: all.map(({ entries, joined, ...u }) => u) });
});
api.get('/players/:name', async (req, res) => {
  const key = req.params.name.toLowerCase(), u = (await standings()).find(x => x.username.toLowerCase() === key);
  if (!u) throw new HttpError(404, 'No account with that name.');
  res.json({ player: u });
});

/* Submissions */
async function pendingRoom(userId) {
  const [c] = await q("SELECT count(*)::int AS n FROM icl_submissions WHERE user_id=$1 AND status='pending'", [userId]);
  if (c.n >= MAX_PENDING) throw new HttpError(429, `You already have ${MAX_PENDING} submissions waiting. Wait for staff to review some first.`);
}
api.post('/submissions/level', signedIn, async (req, res) => {
  const f = levelFields(req.body || {}), r = recordFields(req.body, f.date_added);
  if ((await q('SELECT 1 FROM icl_levels WHERE gd_id=$1 AND removed_on IS NULL', [f.gd_id])).length) throw new HttpError(409, 'That level is already on the list.');
  if ((await q("SELECT 1 FROM icl_submissions WHERE kind='level' AND status='pending' AND data->>'gd_id'=$1", [f.gd_id])).length) throw new HttpError(409, 'That level has already been submitted and is waiting for review.');
  await pendingRoom(req.user.id);
  const data = { ...f, wr: r ? r.percent : '', wr_holder: r?.holder || '', wr_video: r?.video || '', wr_date: r?.achieved || '' };
  await q("INSERT INTO icl_submissions (kind, data, user_id) VALUES ('level',$1,$2)", [JSON.stringify(data), req.user.id]);
  done(res);
});
api.post('/submissions/wr', signedIn, async (req, res) => {
  const b = req.body || {}, wanted = text(b.level, 'Level name', 80);
  const found = await q('SELECT id, name FROM icl_levels WHERE removed_on IS NULL AND (lower(name)=lower($1) OR gd_id=$1)', [wanted]);
  if (!found.length) throw new HttpError(404, `There is no level called "${wanted}" on the list. Pick one from the suggestions.`);
  if (found.length > 1) throw new HttpError(409, 'More than one level has that name. Type the level ID instead.');
  const percent = round2(number(b.percent, 'Percentage', 0, 100));
  if (percent <= 0) bad('Percentage must be above 0.');
  const video = link(b.video, 'WR video link'), achieved = date(b.achieved, 'Date achieved', 1);
  await checkBeatsRecord(q, found[0].id, percent, achieved);
  await pendingRoom(req.user.id);
  await q("INSERT INTO icl_submissions (kind, data, level_id, user_id) VALUES ('wr',$1,$2,$3)",
    [JSON.stringify({ level: found[0].name, percent, video, achieved }), found[0].id, req.user.id]);
  done(res);
});
const showSubmission = s => ({ ...s, youtube: youtubeId(s.kind === 'level' ? s.data.showcase : s.data.video) });
api.get('/submissions/mine', signedIn, async (req, res) => {
  const rows = await q('SELECT id, kind, data, status, note, reviewer, created_at, reviewed_at FROM icl_submissions WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [req.user.id]);
  res.json({ submissions: rows.map(showSubmission) });
});
api.get('/staff/submissions', staff, async (req, res) => {
  const pending = req.query.view !== 'reviewed';
  const rows = await q(`SELECT s.id, s.kind, s.data, s.level_id, s.status, s.note, s.reviewer, s.created_at, s.reviewed_at, u.username
    FROM icl_submissions s JOIN icl_users u ON u.id = s.user_id
    WHERE ${pending ? "s.status='pending' ORDER BY s.id" : "s.status<>'pending' ORDER BY s.reviewed_at DESC"} LIMIT 200`);
  res.json({ submissions: rows.map(showSubmission) });
});
async function claim(run, id, status, reviewer, note = '') {
  const [s] = await run(`UPDATE icl_submissions s SET status=$2, reviewer=$3, note=$4, reviewed_at=now() FROM icl_users u
    WHERE s.id=$1 AND s.status='pending' AND u.id=s.user_id RETURNING s.*, u.username`, [id, status, reviewer.username, note]);
  if (!s) throw new HttpError(409, 'Someone already reviewed this submission.');
  return s;
}
api.post('/staff/submissions/:id/accept', staff, async (req, res) => {
  const id = idParam(req.params.id), b = req.body || {};
  await tx(async run => {
    const s = await claim(run, id, 'accepted', req.user);
    if (s.kind === 'level') {
      const f = levelFields(b); f.points = pointsField(b.points);
      const levelId = await createLevel(run, f, recordFields(b, f.date_added));
      await run('UPDATE icl_submissions SET level_id=$1 WHERE id=$2', [levelId, id]);
      await log(run, req.user, `Accepted ${s.username}'s level ${f.name}`);
    } else {
      const [l] = await run('SELECT id, name FROM icl_levels WHERE id=$1 AND removed_on IS NULL FOR UPDATE', [s.level_id]);
      if (!l) throw new HttpError(409, 'That level is no longer on the list, so this record can only be declined.');
      const percent = round2(number(b.percent ?? s.data.percent, 'Percentage', 0.01, 100)), achieved = date(b.achieved ?? s.data.achieved, 'Date achieved', 1);
      await checkBeatsRecord(run, l.id, percent, achieved);
      await addRecord(run, l.id, { holder: s.username, percent, video: s.data.video, achieved });
      await run('UPDATE icl_submissions SET data = data || $1::jsonb WHERE id=$2', [JSON.stringify({ percent, achieved }), id]);
      await log(run, req.user, `Accepted ${s.username}'s record on ${l.name}: ${percent}%`);
    }
  });
  done(res);
});
api.post('/staff/submissions/:id/decline', staff, async (req, res) => {
  const note = text(req.body?.note, 'Reason', 500, true);
  await tx(async run => {
    const s = await claim(run, idParam(req.params.id), 'declined', req.user, note);
    await log(run, req.user, `Declined ${s.username}'s ${s.kind === 'level' ? 'level ' + s.data.name : 'record on ' + s.data.level}`);
  });
  done(res);
});
api.get('/staff/log', staff, async (req, res) => res.json({ log: await q('SELECT id, actor, action, created_at FROM icl_log ORDER BY id DESC LIMIT 150') }));

/* Admin: accounts */
api.get('/admin/users', admin, async (req, res) => {
  const s = String(req.query.q || '').trim().toLowerCase();
  res.json({ users: await q(`SELECT id, username, role, banned, ban_reason, created_at FROM icl_users WHERE strpos(username_key, $1) > 0
    ORDER BY (role='admin') DESC, (role='mod') DESC, username_key LIMIT 200`, [s]) });
});
async function target(run, id) {
  const [u] = await run('SELECT * FROM icl_users WHERE id=$1 FOR UPDATE', [id]);
  if (!u) throw new HttpError(404, 'That account no longer exists.');
  if (u.role === 'admin') throw new HttpError(403, "The admin account can't be changed.");
  return u;
}
api.post('/admin/users/:id/role', admin, async (req, res) => {
  const role = req.body?.role;
  if (!['mod', 'member'].includes(role)) bad('Choose moderator or member.');
  await tx(async run => {
    const u = await target(run, idParam(req.params.id));
    if (u.banned && role === 'mod') bad('Unban this account before promoting it.');
    await run('UPDATE icl_users SET role=$1 WHERE id=$2', [role, u.id]);
    await log(run, req.user, role === 'mod' ? `Promoted ${u.username} to moderator` : `Removed ${u.username} as moderator`);
  });
  done(res);
});
api.post('/admin/users/:id/ban', admin, async (req, res) => {
  const banned = !!req.body?.banned, reason = text(req.body?.reason, 'Reason', 300, true);
  await tx(async run => {
    const u = await target(run, idParam(req.params.id));
    await run("UPDATE icl_users SET banned=$1, ban_reason=$2, role='member' WHERE id=$3", [banned, banned ? reason : '', u.id]);
    if (banned) await run('DELETE FROM icl_sessions WHERE user_id=$1', [u.id]);
    await log(run, req.user, `${banned ? 'Banned' : 'Unbanned'} ${u.username}`);
  });
  done(res);
});

/* Rules and links: everyone reads, only the admin changes them */
api.get('/rules', async (req, res) => res.json({ rules: await q('SELECT id, title, body FROM icl_rules ORDER BY position, id') }));
const ruleFields = b => [text(b?.title, 'Rule title', 120), text(b?.body, 'Rule text', 5000, true)];
api.post('/rules', admin, async (req, res) => {
  await q('INSERT INTO icl_rules (title, body, position) VALUES ($1,$2,(SELECT coalesce(max(position),0)+1 FROM icl_rules))', ruleFields(req.body));
  done(res);
});
api.put('/rules/:id', admin, async (req, res) => {
  const rows = await q('UPDATE icl_rules SET title=$1, body=$2 WHERE id=$3 RETURNING id', [...ruleFields(req.body), idParam(req.params.id)]);
  if (!rows.length) throw new HttpError(404, 'That rule no longer exists.');
  done(res);
});
api.get('/links', async (req, res) => {
  const rows = await q('SELECT id, name, url, image_url, image_rev, image_data IS NOT NULL AS uploaded FROM icl_links ORDER BY position, id');
  res.json({ links: rows.map(l => ({ id: l.id, name: l.name, url: l.url, image_url: l.image_url, uploaded: l.uploaded, image: l.uploaded ? `/api/links/${l.id}/image?v=${l.image_rev}` : l.image_url })) });
});
api.get('/links/:id/image', async (req, res) => {
  const [l] = await q('SELECT image_data, image_type FROM icl_links WHERE id=$1', [idParam(req.params.id)]);
  if (!l?.image_data) throw new HttpError(404, 'No image.');
  res.set({ 'Content-Type': l.image_type, 'Cache-Control': 'public, max-age=604800' }).send(l.image_data);
});
function linkFields(b) {
  const f = { name: text(b?.name, 'Name', 80), url: link(b?.url, 'Link'), image_url: '', data: null, type: null };
  if (b.image_upload) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(b.image_upload);
    if (!m) bad('That image type is not supported. Use a JPG, PNG or WebP.');
    f.type = m[1]; f.data = Buffer.from(m[2], 'base64');
  } else f.image_url = link(b.image_url, 'Image link', true);
  return f;
}
api.post('/links', admin, async (req, res) => {
  const f = linkFields(req.body);
  if (!f.data && !f.image_url) bad('Add a background image: upload one or paste an image link.');
  await q(`INSERT INTO icl_links (name, url, image_url, image_data, image_type, position)
    VALUES ($1,$2,$3,$4,$5,(SELECT coalesce(max(position),0)+1 FROM icl_links))`, [f.name, f.url, f.image_url, f.data, f.type]);
  done(res);
});
api.put('/links/:id', admin, async (req, res) => {
  const id = idParam(req.params.id), f = linkFields(req.body);
  const rows = f.data || f.image_url
    ? await q('UPDATE icl_links SET name=$1, url=$2, image_url=$3, image_data=$4, image_type=$5, image_rev=image_rev+1 WHERE id=$6 RETURNING id', [f.name, f.url, f.image_url, f.data, f.type, id])
    : await q('UPDATE icl_links SET name=$1, url=$2 WHERE id=$3 RETURNING id', [f.name, f.url, id]);  // no new image: keep the old one
  if (!rows.length) throw new HttpError(404, 'That link no longer exists.');
  done(res);
});
for (const kind of ['rules', 'links']) {
  api.delete(`/${kind}/:id`, admin, async (req, res) => { await q(`DELETE FROM icl_${kind} WHERE id=$1`, [idParam(req.params.id)]); done(res); });
  api.post(`/${kind}/order`, admin, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(idParam) : bad('Nothing to reorder.');
    await q(`UPDATE icl_${kind} t SET position = o.n FROM unnest($1::int[]) WITH ORDINALITY AS o(id, n) WHERE t.id = o.id`, [ids]);
    done(res);
  });
}
api.use((req, res) => { throw new HttpError(404, 'Not found.'); });
app.use('/api', api);
app.use((req, res) => res.redirect('/'));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.status || 500, message = err.message;
  if (err.type === 'entity.too.large') message = 'That is too big. Try a smaller image.';
  else if (err.type) message = 'That request could not be read.';
  if (status >= 500 && !(err instanceof HttpError)) { console.error(err); message = 'Something went wrong on the server. Try again in a moment.'; }
  res.status(status).json({ error: message });
});

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`Impossible Cube Challenges List is running on port ${port}`);
  ensureDb().then(() => console.log('Database connected and ready.')).catch(e => console.error(e.message));
});
