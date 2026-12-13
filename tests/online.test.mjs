import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { backup } from 'node:sqlite';
import { createApp } from '../server/index.js';
import { createMatches } from '../server/matches.js';
import { openStore } from '../server/store.js';
import { allActions, newGame } from '../rules.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sector64-test-'));
  const database = join(dir, 'game.sqlite');
  let app;
  t.after(async () => {
    if (app?.listening) {
      app.close();
      await app.storageClosed;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let time = Date.now();
  const provider = async (url, opts) => {
    if (url.endsWith('/token')) return Response.json({ access_token: opts.body.get('code') });
    const token = opts.headers.Authorization.slice(6);
    return Response.json({ id: token, client_id: 'test', login: 'private', real_name: 'Private' });
  };
  app = createApp({
    database, now: () => time, origin: 'https://test.example', clientId: 'test', clientSecret: 'test', fetch: provider,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = 'http://127.0.0.1:' + app.address().port + '/api/';
  function req(path, cookie, body) {
    const headers = { origin: 'https://test.example' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  }
  const client = cookie => async (path, body, status = 200) => {
    const res = await req(path, cookie, body);
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data));
    return data;
  };
  async function login(subject, nick, invalidBrowser = false) {
    const start = await req('auth/start');
    const url = new URL(start.headers.get('location'));
    assert.equal(url.host, 'oauth.yandex.ru');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const popupCookie = start.headers.getSetCookie()[0].split(';')[0];
    const path = 'auth/callback?' + new URLSearchParams({ state: url.searchParams.get('state'), code: subject });
    if (invalidBrowser) assert.equal((await req(path)).headers.get('location'), '/?login=failed');
    const success = await req(path, popupCookie);
    assert.equal(success.status, 303);
    assert.equal(success.headers.get('location'), '/');
    const session = success.headers.getSetCookie()[1];
    assert.match(session, /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
    const cookie = session.split(';')[0];
    const api = client(cookie);
    if (nick) await api('nick', { nick });
    return { api, cookie, path, popupCookie };
  }
  return { req, client, login, advance: amount => { time += amount; }, database, dir };
}

test('OAuth keeps the same profile across sessions and binds the callback to its originating browser', async t => {
  const f = await fixture(t);
  const first = await f.login('player1', 'Магма', true);
  const second = await f.login('player1');
  const profile = await second.api('me');
  assert.equal(profile.player.nick, 'Магма');
  assert.equal(profile.player.stats.bot.games, 0);
  assert.doesNotMatch(JSON.stringify(profile), /private|player1/i);
  assert.equal((await f.req(first.path, first.popupCookie)).headers.get('location'), '/?login=failed');
  const other = await f.login('player2');
  await other.api('nick', { nick: 'МАГМА' }, 409);
  await first.api('logout', {});
  assert.equal((await first.api('me')).player, null);
  assert.equal((await second.api('me')).player.nick, 'Магма');
});

test('a saved bot game resumes in another session, cancels cleanly and only records a completed game once', async t => {
  const f = await fixture(t);
  const first = (await f.login('p1', 'Игрок')).api;
  const second = (await f.login('p1')).api;
  const { match } = await first('bot', {});
  const action = allActions(match.state)[0];
  const moved = (await first('matches/' + match.id, { ...action, kind: 'act', version: match.version })).match;
  const restored = (await second('bot')).match;
  assert.equal(restored.id, match.id);
  assert.ok(restored.version >= moved.version);
  for (const value of Object.values(restored.state.artifacts)) assert.equal(value, true);
  const next = (await second('bot', { replace: true })).match;
  assert.notEqual(next.id, match.id);
  const db = openStore(f.database);
  const won = newGame();
  won.robots = [{ team: 'red', id: 'red-1', index: 6 }, { team: 'blue', id: 'blue-1', index: 23 }];
  won.trophies = { red: 5, blue: 3 };
  won.artifacts = {};
  db.prepare('UPDATE matches SET position = ? WHERE id = ?').run(JSON.stringify(won), next.id);
  db.close();
  const play = { kind: 'act', id: 'red-1', to: 7, version: next.version };
  assert.equal((await second('matches/' + next.id, play)).match.state.result.winner, 'red');
  await first('matches/' + next.id, play, 409);
  assert.equal((await second('me')).player.stats.bot.games, 1);
});

test('invites, bonus timeouts, turn ownership and surrender produce one result for both players', async t => {
  const f = await fixture(t);
  const a = (await f.login('a', 'Игрок А')).api;
  const b = (await f.login('b', 'Игрок Б')).api;
  const c = (await f.login('c', 'Игрок В')).api;
  const { match: lobby } = await a('invite', {});
  assert.equal(lobby.deadline, null);
  assert.equal((await a('join', { id: lobby.id })).match.status, 'waiting');
  const { match } = await b('join', { id: lobby.id });
  const path = 'matches/' + match.id;
  assert.equal(match.deadline - match.serverTime, 60_000);
  await c(path, undefined, 404);
  await c('join', { id: lobby.id }, 404);
  await b(path, { kind: 'pass', version: match.version }, 409);
  f.advance(60_000);
  await a(path, { kind: 'act', id: 'red-1', to: 32, version: match.version }, 409);
  const skipped = (await b(path)).match;
  assert.equal(skipped.state.turn, 'blue');
  assert.deepEqual(skipped.state.robots, match.state.robots);
  const db = openStore(f.database);
  const position = newGame('blue');
  position.stock.blue.move = 2;
  db.prepare('UPDATE matches SET position = ? WHERE id = ?').run(JSON.stringify(position), match.id);
  db.close();
  const bonus = (await b(path, { kind: 'act', id: 'blue-1', to: 4, bonus: 'move', version: skipped.version })).match;
  assert.equal(bonus.state.turn, 'blue');
  assert.equal(bonus.deadline, skipped.deadline);
  await b(path, { kind: 'pass', version: bonus.version }, 409);
  f.advance(60_000);
  const after = (await a(path)).match;
  assert.equal(after.state.turn, 'red');
  assert.equal(after.state.stock.blue.move, 1);
  assert.equal(after.state.robots[0].index, 4);
  await b(path, { kind: 'surrender', version: after.version });
  await b(path, { kind: 'surrender', version: after.version }, 409);
  assert.equal((await a('me')).player.stats.pvp.wins, 1);
  assert.equal((await b('me')).player.stats.pvp.losses, 1);
});

test('both sides see the same saved robot builds, including after reconnecting', async t => {
  const f = await fixture(t);
  const a = (await f.login('a', 'Игрок А')).api;
  const b = (await f.login('b', 'Игрок Б')).api;
  const green = { color: 'green', head: 2, body: 1, legs: 0 };
  const violet = { color: 'violet', head: 1, body: 2, legs: 1 };
  await a('appearance', { kit: { ...green, color: 'unknown' } }, 400);
  await a('appearance', { kit: { ...green, legs: 3 } }, 400);
  assert.deepEqual((await a('appearance', { kit: green, seed: true })).kit, green);
  const { match: lobby } = await a('invite', {});
  const { match: joined } = await b('join', { id: lobby.id });
  assert.equal(joined.nick, 'Игрок Б');
  assert.equal(joined.opponent, 'Игрок А');
  assert.deepEqual(joined.appearances, { red: green, blue: null });
  await b('appearance', { kit: violet });
  const reconnect = (await f.login('b')).api;
  assert.deepEqual((await reconnect('appearance', { kit: green, seed: true })).kit, violet);
  const path = 'matches/' + lobby.id;
  const [{ match: red }, { match: blue }] = await Promise.all([a(path), reconnect(path)]);
  assert.deepEqual(red.appearances, { red: green, blue: violet });
  assert.deepEqual(blue.appearances, red.appearances);
  assert.equal(blue.version, joined.version);
});

test('cancelling search removes the player before the next search starts', async t => {
  const f = await fixture(t);
  const a = (await f.login('a', 'Игрок А')).api;
  const b = (await f.login('b', 'Игрок Б')).api;
  assert.equal((await a('queue', {})).match, null);
  await a('queue/cancel', {});
  assert.equal((await b('queue', {})).match, null);
  assert.deepEqual(await a('queue'), { match: null, searching: false });
  assert.equal((await a('queue', {})).match.opponent, 'Игрок Б');
});

test('20 players form ten distinct matches and leaderboard eligibility is scoped by mode', async t => {
  const f = await fixture(t);
  const players = await Promise.all(Array.from({ length: 20 }, async (_, i) =>
    (await f.login('user-' + i, 'Игрок-' + i)).api));
  await Promise.all(players.map(api => api('queue', {})));
  const matches = await Promise.all(players.map(async api => (await api('duel')).match));
  assert.equal(new Set(matches.map(match => match.id)).size, 10);
  await Promise.all(players.map((api, i) => api('matches/' + matches[i].id)));
  const db = openStore(f.database);
  const record = db.prepare('INSERT INTO results VALUES (?, ?, ?, ?)');
  const first = db.prepare("SELECT id FROM players WHERE nick = 'Игрок-0'").get().id;
  const draws = db.prepare("SELECT id FROM players WHERE nick = 'Игрок-1'").get().id;
  for (const [i, id] of [...new Set(matches.map(match => match.id))].entries()) {
    record.run(id, first, 'bot', i < 6 ? 'win' : i < 8 ? 'loss' : 'draw');
    record.run(id, draws, 'bot', 'draw');
    if (i < 9) {
      db.prepare(`INSERT INTO matches SELECT id || '-pvp', mode, red, blue, 'finished', position,
        version, NULL, event, history, updated, red_seen, blue_seen FROM matches WHERE id = ?`).run(id);
      record.run(id + '-pvp', first, 'pvp', 'win');
    }
  }
  const publicApi = f.client();
  const { rows } = await publicApi('leaders?mode=bot&sort=percent');
  assert.deepEqual(rows.map(row => [row.nick, row.games, row.percent]), [['Игрок-0', 10, 75]]);
  assert.equal((await publicApi('leaders?mode=pvp&sort=percent')).total, 0);
  assert.equal((await publicApi('leaders?mode=bot&sort=games')).rows[1].percent, null);
  const file = join(f.dir, 'backup.sqlite');
  await backup(db, file);
  db.close();
  const copy = openStore(file);
  const recovered = createMatches(copy);
  assert.equal(recovered.stats(first).bot.percent, 75);
  assert.equal(copy.prepare('SELECT count(*) AS total FROM matches WHERE status = ?').get('active').total, 10);
  await recovered.close();
  copy.close();
});
