import {
  ADJACENT, BONUS_COUNTS, SIZE, allActions, applyLegalAction,
  positionKey, publicPosition, skipBonus,
} from './rules.js';
import { duelDistance, duelStep } from './duel.js';

const WIN = 10000;
const SKIP = { kind: 'skip' };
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
  const enemy = own === 'red' ? 'blue' : 'red';
  const caches = Object.keys(state.artifacts).map(Number);
  return { board, control, armies, own, enemy, caches };
}

function isDuel(state, view) {
  return !state.bonus && view.caches.length === 1 && state.robots.length === 2;
}

function winningAction(state, view) {
  const { own, enemy, armies, board, caches } = view;
  function reach(to, kind) {
    for (const cell of ADJACENT[to]) {
      const piece = board[cell];
      if (piece?.team !== own) continue;
      if (!state.bonus || (state.bonus.id === piece.id && state.bonus.kind === kind)) {
        return { id: piece.id, to, kind };
      }
    }
  }
  if (armies[enemy].length === 1) {
    const capture = reach(armies[enemy][0].index, 'attack');
    if (capture) return capture;
  }
  if (caches.length === 1 && !board[caches[0]]) return reach(caches[0], 'move');
}

function nearest(pieces, cell) {
  const distances = DISTANCE[cell];
  let result = Infinity;
  for (const piece of pieces) result = Math.min(result, distances[piece.index]);
  return result;
}

// With one cache and no pending bonus, each side gets one step per turn.
// A runner wins for certain if no opponent can reach any square on its route in time.
function safeFinish(state, view, side) {
  if (state.bonus || view.caches.length !== 1) return null;
  const goal = view.caches[0];
  const rivals = view.armies[side === 'red' ? 'blue' : 'red'];
  const headStart = side === state.turn ? 0 : 1;
  const latest = nearest(rivals, goal) - headStart;
  let best = null;
  for (const piece of view.armies[side]) {
    const length = DISTANCE[goal][piece.index];
    if (length > latest || (best && length >= best.length)) continue;
    if (headStart && nearest(rivals, piece.index) <= headStart) continue;
    const blocked = new Set();
    function nextStep(from, steps) {
      if (blocked.has(from)) return null;
      for (const to of ADJACENT[from]) {
        if (DISTANCE[goal][to] >= DISTANCE[goal][from] || view.board[to]) continue;
        if (to === goal) return to;
        if (nearest(rivals, to) <= steps + headStart) continue;
        if (nextStep(to, steps + 1) !== null) return to;
      }
      blocked.add(from);
      return null;
    }
    const to = nextStep(piece.index, 1);
    if (to !== null) best = { move: { id: piece.id, to, kind: 'move' }, length, plies: 2 * length - 1 + headStart };
  }
  return best;
}

function evaluate(state, view) {
  const { armies, control, caches, own, enemy } = view;
  const activeCell = state.bonus ? armies[own].find(piece => piece.id === state.bonus.id)?.index : null;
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
        if (opponent === own && (!state.bonus ||
            (state.bonus.kind === 'attack' && DISTANCE[cell][activeCell] === 1))) {
          bestCapture = Math.max(bestCapture, danger);
        }
      }
      // A coordinated advance can force material exchanges when both sides guard a cache.
      if (pieces.length >= armies[opponent].length) score += (8 - nearest(armies[opponent], cell)) * 1.8;
    }
    return score - bestCapture * 0.65;
  }

  let score = armyValue(own, enemy) - armyValue(enemy, own);
  const weight = caches.length === 1 ? 105 : caches.length === 2 ? 39 : caches.length === 3 ? 19 : 10;
  for (const cache of caches) {
    const a = nearest(armies[own], cache);
    const b = nearest(armies[enemy], cache);
    // Tempo matters more within striking distance. In particular, guard both of the last two.
    score += weight * (Math.max(0, 5 - a) - Math.max(0, 5 - b));
    score += (b - a) * (caches.length === 1 ? 16 : 1.5);
    score += (control[own][cache] - control[enemy][cache]) * (caches.length <= 2 ? 11 : 3);
  }
  score += ((state.collected?.[own] || 0) - (state.collected?.[enemy] || 0)) * 3;
  return score;
}

function orderedMoves(state, view, preferred, random) {
  const { board, caches, armies, own, enemy, control } = view;
  const locations = new Map(armies[own].map(piece => [piece.id, piece.index]));
  const moves = allActions(state);
  if (state.bonus) moves.push(SKIP);
  const ranked = moves.map(move => {
    let order = 0;
    if (move.kind !== 'skip') {
      const from = locations.get(move.id);
      const to = move.to;
      const threats = control[enemy][to];
      const support = control[own][to] - 1; // The moving piece no longer defends its destination.
      if (board[to]) order += 100;
      if (state.artifacts[to]) order += caches.length === 2 ? 4 : 28;
      if (threats) order -= support ? 12 : 62;
      if (control[enemy][from] && !threats) order += 26;
      order += CENTER[to] - CENTER[from] + Math.min(2, support) * 2;
      if (caches.length) {
        let before = 16, after = 16;
        for (const cell of caches) {
          before = Math.min(before, DISTANCE[from][cell]);
          after = Math.min(after, DISTANCE[to][cell]);
        }
        order += (before - after) * (caches.length <= 2 ? 19 : 5);
      }
    }
    if (preferred && move.id === preferred.id && move.to === preferred.to) order += 1000;
    return { move, order: order + (random ? random() * 0.01 : 0) };
  });
  return ranked.sort((a, b) => b.order - a.order).map(item => item.move);
}

export function botAction(game, random = Math.random, options = {}) {
  if (game.result) return null;
  const root = publicPosition(game);
  const initialView = inspect(root);
  const win = winningAction(root, initialView);
  if (win) return win;
  if (isDuel(root, initialView)) {
    const piece = initialView.armies[root.turn][0];
    const rival = initialView.armies[initialView.enemy][0];
    const to = duelStep(initialView.caches[0], piece.index, rival.index);
    return { id: piece.id, to, kind: 'move' };
  }
  const finish = safeFinish(root, initialView, root.turn);
  if (finish) return finish.move;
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
    if (move.kind === 'skip') return reply(skipBonus(state), alpha, beta);
    if (!state.artifacts[move.to]) {
      return reply(applyLegalAction(state, move).state, alpha, beta);
    }
    const bag = state.remainingBonuses || BONUS_COUNTS;
    const kinds = Object.keys(bag).filter(kind => bag[kind] > 0);
    if (kinds.length === 1) {
      return reply(applyLegalAction(state, move, kinds[0]).state, alpha, beta);
    }
    // A pickup is a chance node. Each legal continuation gets its own best reply
    // after the reveal, weighted by the number of copies still in the public bag.
    let sum = 0, count = 0;
    for (const kind of kinds) {
      const child = applyLegalAction(state, move, kind).state;
      sum += bag[kind] * reply(child, -Infinity, Infinity);
      count += bag[kind];
    }
    return sum / count;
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
    if (winningAction(state, view)) return WIN - ply - 1;
    if (isDuel(state, view)) {
      const distance = duelDistance(view.caches[0], view.armies[view.own][0].index, view.armies[view.enemy][0].index);
      return Math.sign(distance) * (WIN - ply - Math.abs(distance));
    }
    if (view.caches.length === 1 && !state.bonus) {
      const finish = safeFinish(state, view, view.own);
      if (finish) return WIN - ply - finish.plies;
      const loss = safeFinish(state, view, view.enemy);
      if (loss) return -WIN + ply + loss.plies;
    }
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
