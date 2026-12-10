import {
  ADJACENT, BASES, HIT_CHANCE, SIZE, allActions, applyLegalAction,
  endTurn, other, positionKey, publicPosition, raidGoal,
} from './rules.js';
import { duelPlan } from './duel.js';

const WIN = 10000;
const PASS = { kind: 'pass' };
const DISTANCE = Array.from({ length: SIZE ** 2 }, (_, a) =>
  Array.from({ length: SIZE ** 2 }, (_, b) =>
    Math.abs(a % SIZE - b % SIZE) + Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE))));
const CENTER = DISTANCE.map(row => 6 - Math.min(row[27], row[28], row[35], row[36]));

function inspect(state) {
  const board = Array(SIZE ** 2);
  const control = { red: new Uint8Array(SIZE ** 2), blue: new Uint8Array(SIZE ** 2) };
  const armies = { red: [], blue: [] };
  for (const piece of state.robots) {
    board[piece.index] = piece;
    armies[piece.team].push(piece);
    for (const cell of ADJACENT[piece.index]) control[piece.team][cell]++;
  }
  const own = state.turn;
  const enemy = other(own);
  const caches = Object.keys(state.artifacts).map(Number);
  return { board, control, armies, own, enemy, caches };
}

function duel(state, view) {
  if (state.played || view.caches.length || state.robots.length !== 2) return;
  if (Object.values(state.stock).some(stock => stock.move || stock.attack)) return;
  const piece = view.armies[view.own][0];
  const rival = view.armies[view.enemy][0];
  const { score, to } = duelPlan(raidGoal(state, view.own), raidGoal(state, view.enemy), piece.index, rival.index);
  return { score, move: { id: piece.id, to, kind: to === rival.index ? 'attack' : 'move' } };
}

function guaranteedWin(state, view) {
  const goal = raidGoal(state, view.own);
  if (goal === null || view.board[goal]) return;
  const bonus = state.played ? 'move' : undefined;
  if (bonus && !state.stock[view.own].move) return;
  for (const cell of ADJACENT[goal]) {
    const piece = view.board[cell];
    if (piece?.team === view.own) return { id: piece.id, to: goal, kind: 'move', ...(bonus && { bonus }) };
  }
}

function nearest(pieces, cell) {
  const distances = DISTANCE[cell];
  let result = Infinity;
  for (const piece of pieces) result = Math.min(result, distances[piece.index]);
  return result;
}

function evaluate(state, view) {
  const { armies, control, caches, own, enemy } = view;
  function armyValue(side, opponent) {
    const pieces = armies[side];
    let score = pieces.length * 110;
    let bestCapture = 0;
    for (const piece of pieces) {
      const cell = piece.index;
      const defenders = control[side][cell];
      const attackers = control[opponent][cell];
      score += CENTER[cell] * 2 + Math.min(defenders, 2) * 3;
      if (attackers) {
        const danger = defenders ? (attackers > defenders ? 20 : 10) : 40;
        score -= danger;
        if (opponent === own && (!state.played || state.stock[own].attack)) {
          bestCapture = Math.max(bestCapture, danger);
        }
      }
      // A coordinated advance can force material exchanges when both sides guard a cache.
      if (pieces.length >= armies[opponent].length) score += (8 - nearest(armies[opponent], cell)) * 1.8;
    }
    return score - bestCapture * 0.65;
  }

  function pressure(attacker, defender) {
    const base = BASES[defender];
    const distance = nearest(armies[attacker], base);
    const guards = control[defender][base];
    const active = state.trophies[defender] > 0;
    const approach = 14 - distance;
    const threat = Math.max(0, 5 - distance);
    return approach * (active ? 9 : 2) + threat ** 2 * (active ? 14 : 2)
      - Math.min(guards, 2) * (active ? 8 : 2);
  }

  let score = armyValue(own, enemy) - armyValue(enemy, own);
  score += pressure(own, enemy) - pressure(enemy, own);
  for (const cache of caches) {
    const a = nearest(armies[own], cache);
    const b = nearest(armies[enemy], cache);
    score += 9 * (Math.max(0, 5 - a) - Math.max(0, 5 - b));
    score += (control[own][cache] - control[enemy][cache]) * 3;
  }
  score += (state.trophies[own] - state.trophies[enemy]) * 3;
  score += 12 * (state.stock[own].move - state.stock[enemy].move);
  score += 17 * (state.stock[own].attack - state.stock[enemy].attack);
  return score;
}

function orderedMoves(state, view, preferred, random) {
  const { board, caches, armies, own, enemy, control } = view;
  const locations = new Map(armies[own].map(piece => [piece.id, piece.index]));
  const moves = allActions(state);
  if (state.played) moves.push(PASS);
  const ranked = moves.map(move => {
    let order = 0;
    if (move.kind !== 'pass') {
      const from = locations.get(move.id);
      const to = move.to;
      const threats = control[enemy][to];
      const support = control[own][to] - 1; // The moving piece no longer defends its destination.
      if (board[to]) order += armies[enemy].length === 1 ? 180 : 85;
      if (move.bonus) order -= 25;
      if (state.artifacts[to]) order += 27;
      const goal = BASES[enemy];
      order += (DISTANCE[from][goal] - DISTANCE[to][goal]) * (state.trophies[enemy] ? 12 : 4);
      if (threats) order -= support ? 12 : 62;
      if (control[enemy][from] && !threats) order += 26;
      order += CENTER[to] - CENTER[from] + Math.min(2, support) * 2;
      if (caches.length) {
        let before = 16, after = 16;
        for (const cell of caches) {
          before = Math.min(before, DISTANCE[from][cell]);
          after = Math.min(after, DISTANCE[to][cell]);
        }
        order += (before - after) * 5;
      }
    }
    if (preferred && move.id === preferred.id && move.to === preferred.to && move.bonus === preferred.bonus) order += 1000;
    return { move, order: order + (random ? random() * 0.01 : 0) };
  });
  return ranked.sort((a, b) => b.order - a.order).map(item => item.move);
}

export function botAction(game, random = Math.random, options = {}) {
  if (game.result) return null;
  const root = publicPosition(game);
  const initialView = inspect(root);
  const win = guaranteedWin(root, initialView);
  if (win) return win;
  const ending = duel(root, initialView);
  if (ending) return ending.move;
  let candidates = orderedMoves(root, initialView, null, random);
  if (candidates.length < 2) return candidates[0] || null;

  const table = new Map();
  const recent = new Set(options.recentPositions || []);
  const maxNodes = options.maxNodes ?? 40000;
  const deadline = performance.now() + (options.timeMs ?? 600);
  const exhausted = Symbol('search limit');
  let nodes = 0;

  function follow(state, move, depth, alpha, beta, ply) {
    function reply(child, low, high) {
      // Prefer a fresh continuation to walking back into the same actual position.
      const cost = ply === 1 && recent.size && recent.has(positionKey(child)) ? 24 : 0;
      if (child.turn === state.turn) return search(child, depth, low + cost, high + cost, ply) - cost;
      return -search(child, depth, -high - cost, -low - cost, ply) - cost;
    }
    if (move.kind === 'pass') return reply(endTurn(state), alpha, beta);
    const attack = move.kind === 'attack';
    if (!attack && !state.artifacts[move.to]) {
      return reply(applyLegalAction(state, move).state, alpha, beta);
    }

    function hit(low, high) {
      if (!state.artifacts[move.to]) return reply(applyLegalAction(state, move).state, low, high);
      // Pickup outcomes depend only on the remaining public supply.
      const bag = state.remainingBonuses;
      const kinds = Object.keys(bag).filter(kind => bag[kind] > 0);
      if (kinds.length === 1) return reply(applyLegalAction(state, move, kinds[0]).state, low, high);
      let sum = 0, count = 0;
      for (const kind of kinds) {
        sum += bag[kind] * reply(applyLegalAction(state, move, kind).state, -Infinity, Infinity);
        count += bag[kind];
      }
      return sum / count;
    }
    if (!attack) return hit(alpha, beta);
    const miss = applyLegalAction(state, move, undefined, true).state;
    return HIT_CHANCE * hit(-Infinity, Infinity) + (1 - HIT_CHANCE) * reply(miss, -Infinity, Infinity);
  }

  function search(state, depth, alpha, beta, ply) {
    nodes++;
    if (nodes > maxNodes || (nodes % 64 === 0 && performance.now() >= deadline)) throw exhausted;
    if (state.result) {
      if (!state.result.winner) return 0;
      return (state.result.winner === state.turn ? 1 : -1) * (WIN - ply);
    }
    const key = positionKey(state);
    const cached = table.get(key);
    // Include root distance in mate scores. Reuse bounds only at the same horizon.
    if (cached?.depth === depth && cached.ply === ply) {
      if (cached.bound === 'exact' || (cached.bound === 'lower' && cached.score >= beta) ||
          (cached.bound === 'upper' && cached.score <= alpha)) return cached.score;
    }
    const view = inspect(state);
    if (guaranteedWin(state, view)) return WIN - ply - 1;
    const ending = duel(state, view);
    if (ending) return ending.score * (WIN - ply - 1);
    if (depth === 0) {
      const score = evaluate(state, view);
      table.set(key, { depth, ply, score, bound: 'exact' });
      return score;
    }
    const startAlpha = alpha;
    const moves = orderedMoves(state, view, cached?.move);
    let best = -Infinity, bestMove;
    for (const move of moves) {
      const score = follow(state, move, depth - 1, alpha, beta, ply + 1);
      if (score > best) { best = score; bestMove = move; }
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    const bound = best <= startAlpha ? 'upper' : best >= beta ? 'lower' : 'exact';
    table.set(key, { depth, ply, score: best, move: bestMove, bound });
    return best;
  }

  let choice = candidates[0];
  for (let depth = 1; depth <= (options.maxDepth ?? 8); depth++) {
    const ranked = [];
    let best = -Infinity;
    try {
      for (const move of candidates) {
        const score = follow(root, move, depth - 1, best, Infinity, 1);
        ranked.push({ move, score });
        best = Math.max(best, score);
      }
    } catch (error) {
      if (error !== exhausted) throw error;
      break;
    }
    // Only a completely searched iteration may replace the previous decision.
    ranked.sort((a, b) => b.score - a.score);
    candidates = ranked.map(item => item.move);
    choice = candidates[0];
    if (best >= WIN - depth - 1) break;
  }
  return choice;
}
