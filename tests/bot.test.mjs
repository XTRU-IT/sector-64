import assert from 'node:assert/strict';
import test from 'node:test';
import { ADJACENT, BASES, act, botAction, newGame, positionKey, publicPosition } from '../game.js';
import { duelDistance, duelStep } from '../duel.js';

function position(red, blue, artifacts, bonus = null) {
  const robots = Object.entries({ red, blue }).flatMap(([team, cells]) =>
    cells.map((index, i) => ({ team, index, id: team + i })));
  const remainingBonuses = { move: 0, attack: 0, point: 0 };
  for (const kind of Object.values(artifacts)) remainingBonuses[kind]++;
  return { ...newGame('red'), robots, artifacts, remainingBonuses, bonus };
}

const choose = state => botAction(state, () => .5, { maxNodes: 16000, timeMs: Infinity });

test('take a defended base with a stock of trophies', () => {
  const state = position([6, 35], [BASES.blue, 55], { 0: 'attack' });
  state.trophies = { blue: 3, red: 1 };
  const choice = choose(state);
  assert.deepEqual(choice, { id: 'red0', to: BASES.blue, kind: 'attack' });
  const won = act(state, choice.id, choice.to);
  assert.deepEqual(won.state.result, { winner: 'red', reason: 'raid' });
  assert.deepEqual(won.state.trophies, { blue: 0, red: 4 });
  assert.equal(won.event.raided, 3);
  assert.equal(state.trophies.blue, 3);
});

test('scout an empty base and collect the last artifact without ending the match', () => {
  const state = position([6, 9], [27, 55], { 10: 'point' });
  assert.equal(act(state, 'red0', BASES.blue).state.result, null);
  const pickup = act(state, 'red1', 10).state;
  assert.equal(pickup.result, null);
  assert.deepEqual(pickup.trophies, { blue: 0, red: 2 });
  assert.deepEqual(pickup.artifacts, {});
  assert.notEqual(positionKey(state), positionKey({ ...state, trophies: { blue: 1, red: 0 } }));
});

test('destroying the last enemy robot still wins', () => {
  const state = position([1, 35], [36], { 0: 'move', 63: 'point' });
  const move = choose(state);
  assert.equal(move.to, 36);
  assert.deepEqual(act(state, move.id, move.to).state.result, { winner: 'red', reason: 'elimination' });
});

test('avoid giving an adjacent enemy a winning move onto the newly stocked base', () => {
  const state = position([1, 41], [48, 62], { 0: 'point' });
  const pickup = act(state, 'red0', 0).state;
  assert.equal(act(pickup, 'blue0', BASES.red).state.result.winner, 'blue');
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

test('win a race for a distant base when the rival has no route to victory', () => {
  const state = position([0], [48], {});
  state.trophies.blue = 2;
  assert.deepEqual(choose(state), { id: 'red0', to: 1, kind: 'move' });
});

test('one-on-one endings choose optimal actions with asymmetric base goals', () => {
  for (const [goal, rivalGoal] of [[7, 56], [56, 7], [7, null], [null, 56], [null, null]]) {
    for (let us = 0; us < 64; us++) {
      for (let them = 0; them < 64; them++) {
        if (us === them) continue;
        function outcome(to) {
          if (to === goal || to === them) return 1;
          const reply = duelDistance(rivalGoal, goal, them, to);
          return reply < 0 ? 1 - reply : reply > 0 ? -1 - reply : 0;
        }
        const legal = ADJACENT[us];
        const distances = legal.map(outcome);
        const wins = distances.filter(distance => distance > 0);
        const best = wins.length ? Math.min(...wins) : distances.includes(0) ? 0 : Math.min(...distances);
        const chosen = duelStep(goal, rivalGoal, us, them);
        assert.equal(duelDistance(goal, rivalGoal, us, them), best);
        assert.ok(legal.includes(chosen));
        assert.equal(outcome(chosen), best);
      }
    }
  }
});
