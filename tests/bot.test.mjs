import assert from 'node:assert/strict';
import test from 'node:test';
import { ADJACENT, act, botAction, newGame, publicPosition } from '../game.js';
import { duelDistance, duelStep } from '../duel.js';

function position(red, blue, artifacts, bonus = null) {
  const robots = Object.entries({ red, blue }).flatMap(([team, cells]) =>
    cells.map((index, i) => ({ team, index, id: team + i })));
  const remainingBonuses = { move: 0, attack: 0, point: 0 };
  for (const kind of Object.values(artifacts)) remainingBonuses[kind]++;
  return { ...newGame('red'), robots, artifacts, remainingBonuses, bonus };
}

const choose = state => botAction(state, () => .5, { maxNodes: 16000, timeMs: Infinity });

test('take either immediate victory, irrespective of the point totals', () => {
  const relic = position([1, 35], [27, 55], { 0: 'attack' });
  relic.scores.blue = 8;
  assert.equal(choose(relic).to, 0);
  const squad = position([1, 35], [36], { 0: 'move', 63: 'point' });
  assert.equal(choose(squad).to, 36);
});

test('do not hand the opponent the last artifact', () => {
  const state = position([1, 41], [62, 29], { 0: 'attack', 63: 'point' });
  assert.equal(act(act(state, 'red0', 0).state, 'blue0', 63).state.result.winner, 'blue');
  const move = choose(state);
  assert.notEqual(move.to, 0);
  assert.ok(act(state, move.id, move.to));
});

test('take the undefended robot when the other capture loses the attacker', () => {
  const state = position([27, 49], [26, 28, 29], { 0: 'move', 54: 'attack', 63: 'point' });
  assert.deepEqual(choose(state), { id: 'red0', to: 26, kind: 'attack' });
});

test('decline an optional step that would lose the last robot', () => {
  const state = position([0], [2, 16], { 45: 'attack', 63: 'point' }, { id: 'red0', kind: 'move' });
  assert.deepEqual(choose(state), { kind: 'skip' });
});

test('only revealed counts affect decisions, hidden contents are never read', () => {
  const state = position([10], [19], { 18: 'attack', 63: 'point' });
  const concealed = { ...state, artifacts: { 18: 'point', 63: 'attack' } };
  const expected = choose(state);
  assert.deepEqual(choose(concealed), expected);
  concealed.artifacts = new Proxy(concealed.artifacts, { get() { throw Error('unopened artifact'); } });
  assert.deepEqual(Object.values(publicPosition(concealed).artifacts), [true, true]);
  assert.deepEqual(choose(concealed), expected);
  const revealed = act(state, 'red0', 18).state;
  assert.deepEqual(revealed.remainingBonuses, { move: 0, attack: 0, point: 1 });
  assert.deepEqual(state.remainingBonuses, { move: 0, attack: 1, point: 1 });
});

test('use the public bag to distinguish a winning bonus shot from a losing pickup', () => {
  const shot = position([10], [19], { 18: 'attack', 63: 'attack' });
  assert.equal(choose(shot).to, 18);
  const bonus = act(shot, 'red0', 18).state;
  assert.deepEqual(choose(bonus), { id: 'red0', to: 19, kind: 'attack' });
  const points = position([10], [19], { 18: 'point', 63: 'point' });
  assert.notEqual(choose(points).to, 18);
});

test('follow a safe route all the way to a distant last artifact', () => {
  const state = position([56, 8], [7, 6], { 63: 'point' });
  assert.deepEqual(choose(state), { id: 'red0', to: 57, kind: 'move' });
});

test('every one-on-one ending chooses a legal move with the optimal outcome and distance', () => {
  for (const goal of [0, 9, 18, 27, 36, 45, 54, 63]) {
    for (let us = 0; us < 64; us++) {
      for (let them = 0; them < 64; them++) {
        if (us === goal || them === goal || us === them) continue;
        function outcome(to) {
          if (to === goal || to === them) return 1;
          const reply = duelDistance(goal, them, to);
          return reply < 0 ? 1 - reply : reply > 0 ? -1 - reply : 0;
        }
        const legal = ADJACENT[us];
        const distances = legal.map(outcome);
        const wins = distances.filter(distance => distance > 0);
        const best = wins.length ? Math.min(...wins) : distances.includes(0) ? 0 : Math.min(...distances);
        const chosen = duelStep(goal, us, them);
        assert.equal(duelDistance(goal, us, them), best);
        assert.ok(legal.includes(chosen));
        assert.equal(outcome(chosen), best);
      }
    }
  }
});
