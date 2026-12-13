import { createServer } from 'node:http';
import { once } from 'node:events';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { createMatches } from './matches.js';
import { openStore } from './store.js';
import { readRobot } from '../robot-config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
};
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
};

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw Object.assign(new Error('json_required'), { status: 415 });
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 4096) {
      req.resume();
      throw Object.assign(new Error('too_large'), { status: 413 });
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Invalid JSON. */ }
  throw Object.assign(new Error('invalid_json'), { status: 400 });
}

export function createApp(config) {
  const db = openStore(config.database);
  const auth = createAuth(db, config);
  const matches = createMatches(db, config.now);
  const { origin } = config;

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url, origin);
    const path = url.pathname;
    const get = req.method === 'GET';
    const post = req.method === 'POST';
    if (path === '/api/health' && get) return json(res, 200, { ok: true, login: auth.configured });
    if (!path.startsWith('/api/')) {
      if (!config.static || (!get && req.method !== 'HEAD')) return json(res, 404, { error: 'not_found' });
      const file = join(root, path === '/' ? 'index.html' : path);
      const name = relative(root, file);
      if (!/^assets[\\/]/.test(name) && !(dirname(name) === '.' && /\.(html|css|js)$/.test(name))) {
        return json(res, 404, { error: 'not_found' });
      }
      const stats = statSync(file, { throwIfNoEntry: false });
      if (!stats?.isFile()) return json(res, 404, { error: 'not_found' });
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Length': stats.size });
      if (get) createReadStream(file).on('error', () => res.destroy()).pipe(res);
      else res.end();
      return;
    }
    if (post && req.headers.origin !== origin) return json(res, 403, { error: 'origin' });
    if (path.startsWith('/api/auth/') && get) {
      if (!auth.configured) return json(res, 503, { error: 'login_unavailable' });
      if (path === '/api/auth/start') {
        const invite = url.searchParams.get('invite');
        return auth.start(res, idPattern.test(invite ?? '') ? invite : null);
      }
      if (path === '/api/auth/callback') return auth.callback(req, res, url.searchParams);
    }
    if (path === '/api/leaders' && get) {
      const mode = url.searchParams.get('mode');
      const sort = url.searchParams.get('sort');
      const offset = Number(url.searchParams.get('offset') ?? 0);
      if (!['bot', 'pvp'].includes(mode) || !['games', 'percent'].includes(sort) ||
          !Number.isSafeInteger(offset) || offset < 0) return json(res, 400, { error: 'filters' });
      return json(res, 200, matches.leaders(mode, sort, offset));
    }
    const player = auth.player(req);
    if (path === '/api/me' && get) return json(res, 200, {
      login: auth.configured, player: player && { nick: player.nick, stats: matches.stats(player.id) },
    });
    if (path === '/api/logout' && post) {
      auth.logout(req, res);
      return json(res, 200, {});
    }
    if (!player) return json(res, 401, { error: 'login_required' });
    if (path === '/api/nick' && post) {
      const body = await readBody(req);
      const nick = typeof body.nick === 'string' ? body.nick.normalize('NFKC').trim() : '';
      if (!/^[\p{L}\p{N}][\p{L}\p{N}_ -]{1,22}[\p{L}\p{N}]$/u.test(nick)) {
        return json(res, 400, { error: 'invalid_nick' });
      }
      const key = nick.toLowerCase();
      const taken = db.prepare('SELECT id FROM players WHERE nick_key = ?').get(key);
      if (taken && taken.id !== player.id) return json(res, 409, { error: 'nick_taken' });
      const profile = db.prepare(`
        UPDATE players SET nick = coalesce(nick, ?), nick_key = coalesce(nick_key, ?) WHERE id = ? RETURNING nick
      `).get(nick, key, player.id);
      return json(res, 200, { player: { nick: profile.nick, stats: matches.stats(player.id) } });
    }
    if (!player.nick) return json(res, 403, { error: 'nick_required' });
    if (path === '/api/appearance' && post) {
      const body = await readBody(req);
      const kit = readRobot(body.kit);
      if (!kit) return json(res, 400, { error: 'invalid_appearance' });
      return json(res, 200, { kit: matches.setAppearance(player.id, kit, body.seed === true) });
    }
    if (path === '/api/bot' && get) return json(res, 200, { match: matches.bot(player.id) });
    if (path === '/api/bot' && post) {
      const body = await readBody(req);
      return json(res, 200, { match: matches.newBot(player.id, body.replace === true) });
    }
    if (path === '/api/duel' && get) return json(res, 200, { match: matches.active(player.id) });
    if (path === '/api/invite' && post) return json(res, 200, { match: matches.invite(player.id) });
    if (path === '/api/join' && post) {
      const { id } = await readBody(req);
      const result = typeof id === 'string' && idPattern.test(id) && matches.join(id, player.id);
      if (!result) return json(res, 404, { error: 'invite_unavailable' });
      if (result.conflict) return json(res, 409, { error: 'duel_active', match: result.match });
      return json(res, 200, { match: result });
    }
    if (path === '/api/queue' && post) return json(res, 200, { match: matches.search(player.id) });
    if (path === '/api/queue' && get) return json(res, 200, matches.waitingStatus(player.id));
    if (path === '/api/queue/cancel' && post) {
      matches.removeQueue(player.id);
      return json(res, 200, { match: matches.active(player.id) });
    }
    const id = path.startsWith('/api/matches/') && path.slice('/api/matches/'.length);
    if (id && idPattern.test(id)) {
      if (get) {
        const match = matches.find(id, player.id);
        if (match) return json(res, 200, { match });
      }
      if (post) {
        const change = matches.update(id, player.id, await readBody(req));
        if (change) return json(res, change.error ? 409 : 200, change);
      }
    }
    return json(res, 404, { error: 'not_found' });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (!error.status) console.error(error);
      if (!res.headersSent) json(res, error.status ?? 500, { error: error.status ? error.message : 'server_error' });
      else res.destroy();
    });
  });
  server.storageClosed = once(server, 'close')
    .then(() => matches.close())
    .then(() => db.close());
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const port = Number(process.env.PORT ?? 8787);
  const app = createApp({
    origin: process.env.SECTOR64_ORIGIN ?? `http://127.0.0.1:${port}`,
    database: process.env.SECTOR64_DATABASE ?? 'sector64.sqlite',
    clientId: process.env.YANDEX_CLIENT_ID,
    clientSecret: process.env.YANDEX_CLIENT_SECRET,
    static: process.env.SECTOR64_STATIC !== '0',
  });
  app.listen(port, '127.0.0.1');
  process.once('SIGTERM', () => app.close());
}
