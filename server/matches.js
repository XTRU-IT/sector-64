import { randomInt, randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { act, skipTurn, newGame, other, positionKey, publicPosition, resumePosition } from '../rules.js';

const TURN_MS = 60_000;
const WAIT_MS = 60_000;
const INACTIVE_MS = 10 * 60_000;
const INVITE_MS = 24 * 60 * 60_000;
const random = () => randomInt(2 ** 32) / 2 ** 32;

export function createMatches(db, now = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY, mode TEXT NOT NULL, red INTEGER NOT NULL REFERENCES players(id),
      blue INTEGER REFERENCES players(id), status TEXT NOT NULL, position TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0, deadline INTEGER, event TEXT, history TEXT NOT NULL DEFAULT '[]',
      updated INTEGER NOT NULL, red_seen INTEGER NOT NULL, blue_seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS matches_red ON matches(red, mode, status);
    CREATE INDEX IF NOT EXISTS matches_blue ON matches(blue, mode, status);
    CREATE TABLE IF NOT EXISTS results (
      match TEXT NOT NULL REFERENCES matches(id), player INTEGER NOT NULL REFERENCES players(id),
      mode TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (match, player)
    );
    CREATE INDEX IF NOT EXISTS results_player ON results(player, mode);
    CREATE TABLE IF NOT EXISTS queue (
      player INTEGER PRIMARY KEY REFERENCES players(id), since INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS robot_appearances (
      player INTEGER PRIMARY KEY REFERENCES players(id), kit TEXT NOT NULL
    );
  `);
  const playerDetails = db.prepare(`
    SELECT nick, kit FROM players LEFT JOIN robot_appearances ON robot_appearances.player = players.id
    WHERE players.id = ?
  `);

  function setAppearance(player, kit, seed) {
    db.prepare(`
      INSERT INTO robot_appearances VALUES (?, ?)
      ON CONFLICT(player) DO UPDATE SET kit = excluded.kit WHERE NOT ?
    `).run(player, JSON.stringify(kit), Number(seed));
    return JSON.parse(playerDetails.get(player).kit);
  }
  const get = id => db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
  const active = (player, mode) => db.prepare(`
    SELECT * FROM matches WHERE mode = ? AND status = 'active' AND (red = ? OR blue = ?) LIMIT 1
  `).get(mode, player, player);
  const botSave = player => db.prepare(`
    SELECT * FROM matches WHERE red = ? AND mode = 'bot' AND status IN ('active', 'finished')
    ORDER BY rowid DESC LIMIT 1
  `).get(player);
  const removeQueue = player => db.prepare('DELETE FROM queue WHERE player = ?').run(player);
  const pending = new Map();
  let worker;
  let working;
  let closed = false;

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function create(mode, red, blue = null) {
    const id = randomUUID();
    const time = now();
    const waiting = mode === 'pvp' && !blue;
    db.prepare(`
      INSERT INTO matches (id, mode, red, blue, status, position, deadline, updated, red_seen, blue_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, mode, red, blue, waiting ? 'waiting' : 'active',
      JSON.stringify(newGame('red', random)), mode === 'pvp' && blue ? time + TURN_MS : null, time, time, time);
    return get(id);
  }

  function save(match, position, event = null) {
    const time = now();
    const history = match.mode === 'bot' ? [...JSON.parse(match.history), positionKey(position)].slice(-32) : [];
    let deadline = null;
    if (match.mode === 'pvp' && !position.result) {
      deadline = position.turnNumber === JSON.parse(match.position).turnNumber ? match.deadline : time + TURN_MS;
    }
    transaction(() => {
      db.prepare(`
        UPDATE matches SET position = ?, version = version + 1, deadline = ?, event = ?, history = ?, status = ?, updated = ?
        WHERE id = ?
      `).run(JSON.stringify(position), deadline, event ? JSON.stringify(event) : null, JSON.stringify(history),
        position.result ? 'finished' : 'active', time, match.id);
      if (position.result) {
        const record = db.prepare('INSERT INTO results VALUES (?, ?, ?, ?)');
        for (const team of ['red', 'blue']) {
          if (!match[team]) continue;
          const winner = position.result.winner;
          record.run(match.id, match[team], match.mode, winner ? (winner === team ? 'win' : 'loss') : 'draw');
        }
      }
    });
    return get(match.id);
  }

  function cancel(match) {
    db.prepare(`
      UPDATE matches SET status = 'cancelled', version = version + 1, deadline = NULL, event = NULL, updated = ?
      WHERE id = ?
    `).run(now(), match.id);
    pending.delete(match.id);
    return get(match.id);
  }

  function tick(match) {
    const time = now();
    if (match.status === 'waiting' && match.updated <= time - INVITE_MS) return cancel(match);
    if (match.status !== 'active') return match;
    const position = JSON.parse(match.position);
    const resumed = resumePosition(position);
    if (resumed !== position) return save(match, resumed);
    if (match.mode !== 'pvp') return match;
    if (match.red_seen <= time - INACTIVE_MS && match.blue_seen <= time - INACTIVE_MS) return cancel(match);
    return match.deadline > time ? match : save(match, skipTurn(position));
  }

  function pump() {
    if (closed || working || !pending.size) return;
    if (!worker) {
      const search = new Worker(new URL('./bot-search.js', import.meta.url));
      worker = search;
      search.on('message', action => {
        const request = working;
        try {
          const current = get(request.id);
          if (current.status === 'active' && current.version === request.version && action) {
            const position = JSON.parse(current.position);
            const update = act(position, action.id, action.to, action.bonus, random);
            if (update) {
              const next = save(current, update.state, update.event);
              working = null;
              scheduleBot(next);
            }
          }
        } finally {
          if (working === request) working = null;
          pump();
        }
      });
      search.on('error', error => console.error('Bot search failed:', error.message));
      search.on('exit', () => {
        if (worker === search) {
          worker = null;
          working = null;
          pump();
        }
      });
    }
    const [id, request] = pending.entries().next().value;
    pending.delete(id);
    working = request;
    worker.postMessage(request);
  }

  function scheduleBot(match) {
    if (match.mode !== 'bot' || match.status !== 'active' || working?.id === match.id || pending.has(match.id)) return;
    const position = JSON.parse(match.position);
    if (position.turn !== 'blue') return;
    pending.set(match.id, {
      id: match.id, version: match.version, position: publicPosition(position), recentPositions: JSON.parse(match.history),
    });
    pump();
  }

  function view(match, player) {
    if (!match || (match.red !== player && match.blue !== player)) return null;
    match = tick(match);
    const team = player === match.red ? 'red' : 'blue';
    const time = now();
    if (match.status === 'active' && match.mode === 'pvp' && match[team + '_seen'] < time - 10_000) {
      const touch = team === 'red'
        ? 'UPDATE matches SET red_seen = ? WHERE id = ?'
        : 'UPDATE matches SET blue_seen = ? WHERE id = ?';
      db.prepare(touch).run(time, match.id);
    }
    const own = match.mode === 'pvp' ? playerDetails.get(player) : null;
    const rival = match[other(team)] ? playerDetails.get(match[other(team)]) : null;
    const appearances = own && {
      [team]: own.kit ? JSON.parse(own.kit) : null,
      [other(team)]: rival?.kit ? JSON.parse(rival.kit) : null,
    };
    scheduleBot(match);
    return {
      id: match.id, mode: match.mode, team, nick: own?.nick ?? null, opponent: rival?.nick ?? null,
      appearances, status: match.status,
      state: publicPosition(JSON.parse(match.position)), version: match.version,
      deadline: match.deadline, serverTime: time, event: match.event ? JSON.parse(match.event) : null,
    };
  }

  function newBot(player, replace) {
    const existing = active(player, 'bot');
    if (existing && !replace) return view(existing, player);
    return view(transaction(() => {
      if (existing) cancel(existing);
      return create('bot', player);
    }), player);
  }

  function invite(player) {
    const existing = active(player, 'pvp');
    if (existing) return view(existing, player);
    const waiting = db.prepare(`
      SELECT * FROM matches WHERE mode = 'pvp' AND red = ? AND status = 'waiting' AND updated > ?
      ORDER BY rowid DESC LIMIT 1
    `).get(player, now() - INVITE_MS);
    removeQueue(player);
    return view(waiting ?? create('pvp', player), player);
  }

  function join(id, player) {
    const row = get(id);
    if (!row || row.mode !== 'pvp') return null;
    const match = tick(row);
    if (match.red === player || match.blue === player) return view(match, player);
    if (match.status !== 'waiting') return null;
    const existing = active(player, 'pvp');
    if (existing) return { conflict: true, match: view(existing, player) };
    if (active(match.red, 'pvp')) return null;
    const time = now();
    transaction(() => {
      removeQueue(player);
      removeQueue(match.red);
      db.prepare(`
        UPDATE matches SET blue = ?, status = 'active', deadline = ?, version = version + 1,
          updated = ?, red_seen = ?, blue_seen = ? WHERE id = ?
      `).run(player, time + TURN_MS, time, time, time, id);
    });
    return view(get(id), player);
  }

  function search(player) {
    const existing = active(player, 'pvp');
    if (existing) return view(existing, player);
    const time = now();
    return transaction(() => {
      db.prepare('DELETE FROM queue WHERE expires <= ?').run(time);
      const opponent = db.prepare('SELECT player FROM queue WHERE player != ? ORDER BY since, player LIMIT 1').get(player);
      if (!opponent) {
        db.prepare(`
          INSERT INTO queue VALUES (?, ?, ?) ON CONFLICT(player) DO UPDATE SET expires = excluded.expires
        `).run(player, time, time + WAIT_MS);
        return null;
      }
      removeQueue(player);
      removeQueue(opponent.player);
      return view(create('pvp', opponent.player, player), player);
    });
  }

  function waitingStatus(player) {
    const time = now();
    const match = active(player, 'pvp');
    if (match) return { match: view(match, player), searching: false };
    const row = db.prepare('SELECT expires FROM queue WHERE player = ?').get(player);
    if (!row || row.expires <= time) return { match: null, searching: false };
    if (row.expires < time + WAIT_MS / 2) {
      db.prepare('UPDATE queue SET expires = ? WHERE player = ?').run(time + WAIT_MS, player);
    }
    return { match: null, searching: true };
  }

  function update(id, player, input) {
    const row = get(id);
    if (!row || (row.red !== player && row.blue !== player)) return null;
    const match = tick(row);
    if (match.status === 'waiting' && input.kind === 'cancel' && player === match.red &&
        match.version === input.version) return { match: view(cancel(match), player) };
    if (match.status !== 'active' || match.version !== input.version) return { error: 'position_changed', match: view(match, player) };
    const position = JSON.parse(match.position);
    const team = match.red === player ? 'red' : 'blue';
    if (input.kind === 'surrender' && match.mode === 'pvp') {
      return { match: view(save(match, { ...position, result: { reason: 'surrender', winner: other(team) } }), player) };
    }
    if (position.turn !== team) return { error: 'not_your_turn', match: view(match, player) };
    if (input.kind === 'act' && typeof input.id === 'string' && Number.isInteger(input.to) &&
        [null, 'move', 'attack'].includes(input.bonus ?? null)) {
      const change = act(position, input.id, input.to, input.bonus, random);
      if (change) return { match: view(save(match, change.state, change.event), player) };
    }
    return { error: 'illegal_move', match: view(match, player) };
  }

  const statsSelect = `count(*) AS games, sum(outcome = 'win') AS wins,
    sum(outcome = 'loss') AS losses, sum(outcome = 'draw') AS draws`;
  const percent = row => row.wins + row.losses ? 100 * row.wins / (row.wins + row.losses) : null;
  const stats = player => Object.fromEntries(['bot', 'pvp'].map(mode => {
    const row = db.prepare(`SELECT ${statsSelect} FROM results WHERE player = ? AND mode = ?`).get(player, mode);
    const counts = { games: row.games, wins: row.wins ?? 0, losses: row.losses ?? 0, draws: row.draws ?? 0 };
    return [mode, { ...counts, percent: percent(counts) }];
  }));
  const nickOrder = new Intl.Collator('ru');
  function leaders(mode, sort, offset) {
    const sorted = db.prepare(`
      SELECT players.nick, players.id, ${statsSelect}
      FROM results JOIN players ON players.id = results.player WHERE results.mode = ? GROUP BY players.id
    `).all(mode).map(row => ({ ...row, percent: percent(row) }))
      .filter(row => sort !== 'percent' || (row.games >= 10 && row.percent !== null))
      .sort((a, b) => {
        const byPercent = (b.percent ?? -1) - (a.percent ?? -1);
        const byGames = b.games - a.games;
        return (sort === 'percent' ? byPercent || byGames : byGames || byPercent) ||
          nickOrder.compare(a.nick, b.nick) || a.id - b.id;
      });
    return { total: sorted.length, rows: sorted.slice(offset, offset + 50).map(({ id, ...row }) => row) };
  }

  const timer = setInterval(() => {
    const time = now();
    const due = db.prepare(`
      SELECT * FROM matches WHERE (status = 'active' AND mode = 'pvp' AND deadline <= ?)
        OR (status = 'waiting' AND updated <= ?)
    `).all(time, time - INVITE_MS);
    for (const match of due) tick(match);
  }, 500);
  timer.unref();
  return {
    bot: player => view(botSave(player), player), newBot, invite, join, search, waitingStatus, removeQueue,
    active: player => view(active(player, 'pvp'), player),
    find: (id, player) => {
      const match = get(id);
      return match && (match.red === player || match.blue === player) ? view(tick(match), player) : null;
    },
    update, stats, leaders, setAppearance,
    close() {
      closed = true;
      clearInterval(timer);
      pending.clear();
      return worker?.terminate();
    },
  };
}
