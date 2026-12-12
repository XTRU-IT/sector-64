import assert from 'node:assert/strict';
import test from 'node:test';
import { ADJACENT, BASES, act, botAction, newGame, positionKey, publicPosition, resumePosition } from '../game.js';
import { duelPlan } from '../duel.js';

function position(red, blue, artifacts) {
  const robots = Object.entries({ red, blue }).flatMap(([team, cells]) =>
    cells.map((index, i) => ({ team, index, id: team + i })));
  const remainingBonuses = { move: 0, attack: 0, point: 0 };
  for (const kind of Object.values(artifacts)) remainingBonuses[kind]++;
  return { ...newGame('red'), robots, artifacts, remainingBonuses };
}

const choose = state => botAction(state, () => .5, { maxNodes: 16000, timeMs: Infinity });

test('take a defended base with a stock of trophies', () => {
  const state = position([6, 35], [BASES.blue, 55], {});
  state.trophies = { blue: 3, red: 5 };
  const choice = choose(state);
  assert.deepEqual(choice, { id: 'red0', to: BASES.blue, kind: 'attack' });
  const won = act(state, choice.id, choice.to, null, () => .49);
  assert.deepEqual(won.state.result, { winner: 'red', reason: 'trophies' });
  assert.deepEqual(won.state.trophies, { blue: 0, red: 8 });
  assert.equal(won.event.raided, 3);
  assert.equal(state.trophies.blue, 3);
});

test('the last trophy wins only when its collector holds all eight', () => {
  const state = position([6, 9], [27, 55], { 10: 'point' });
  state.trophies.red = 7;
  assert.equal(act(state, 'red0', BASES.blue).state.result, null);
  assert.equal(choose(state).to, 10);
  const pickup = act(state, 'red1', 10).state;
  assert.deepEqual(pickup.result, { winner: 'red', reason: 'trophies' });
  assert.deepEqual(pickup.trophies, { blue: 0, red: 8 });
  assert.deepEqual(pickup.artifacts, {});
  const split = { ...state, trophies: { blue: 3, red: 4 } };
  assert.notEqual(positionKey(state), positionKey(split));
  assert.equal(act(split, 'red1', 10).state.result, null);
  const raid = act(split, 'red0', BASES.blue).state;
  assert.equal(raid.result, null);
  assert.deepEqual(raid.trophies, { blue: 0, red: 7 });
});

test('destroying the last enemy robot still wins', () => {
  const state = position([1, 35], [36], { 0: 'move', 63: 'point' });
  const move = choose(state);
  assert.equal(move.to, 36);
  assert.deepEqual(act(state, move.id, move.to, null, () => 0).state.result, { winner: 'red', reason: 'elimination' });
  state.stock.red.attack = 1;
  assert.equal(act(state, move.id, move.to, 'attack', () => 0).state.result.reason, 'elimination');
});

test('avoid giving an adjacent enemy a winning move onto the newly stocked base', () => {
  const state = position([1, 41], [48, 62], { 0: 'point' });
  state.trophies.blue = 7;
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

test('resume an older save by passing the already completed turn and keeping its bonus', () => {
  const state = position([0], [2, 16], { 45: 'attack', 63: 'point' });
  state.stock.red.move = 1;
  state.played = true;
  assert.equal(resumePosition(state).turn, 'blue');
  assert.equal(resumePosition(state).stock.red.move, 1);
  state.trophies.red = 8;
  assert.deepEqual(resumePosition(state).result, { winner: 'red', reason: 'trophies' });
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

test('search combines a bonus move and ordinary action to win before the opponent plays', () => {
  const state = position([5], [19, 42], {});
  state.trophies.blue = 7;
  state.trophies.red = 1;
  state.stock.red.move = 1;
  assert.deepEqual(choose(state), { id: 'red0', to: 6, kind: 'move', bonus: 'move' });
});

test('win a race for a distant base when the rival has no route to victory', () => {
  const state = position([0], [48], {});
  state.trophies = { red: 6, blue: 2 };
  assert.deepEqual(choose(state), { id: 'red0', to: 1, kind: 'move' });
});

test('one-on-one scoring prefers an uncontested raid to a 50% shot', () => {
  const plan = duelPlan(BASES.blue, null, 6, 14);
  assert.deepEqual(plan, { to: BASES.blue, score: 1 });
  const attack = duelPlan(null, null, 6, 14);
  assert.equal(attack.to, 14);
  assert.ok(attack.score > 0 && attack.score < 1);
  for (const [goal, rivalGoal] of [[7, 56], [56, 7], [7, null], [null, 56], [null, null]]) {
    for (let us = 0; us < 64; us++) {
      for (let them = 0; them < 64; them++) {
        if (us === them) continue;
        const { score, to } = duelPlan(goal, rivalGoal, us, them);
        assert.ok(ADJACENT[us].includes(to));
        assert.ok(score >= -1 && score <= 1);
      }
    }
  }
});

test('a missed shot leaves both robots and any contested artifact or base stock untouched', () => {
  const state = position([6], [BASES.blue], { [BASES.blue]: 'move' });
  state.trophies.blue = 2;
  const miss = act(state, 'red0', BASES.blue, null, () => .5);
  assert.equal(miss.event.missed, true);
  assert.equal(miss.event.raided, 0);
  assert.equal(miss.state.result, null);
  assert.equal(miss.state.turn, 'blue');
  assert.deepEqual(miss.state.robots, state.robots);
  assert.deepEqual(miss.state.artifacts, state.artifacts);
  assert.deepEqual(miss.state.trophies, state.trophies);
  const hit = act(state, 'red0', BASES.blue, null, () => .4999);
  assert.equal(hit.event.missed, false);
  assert.deepEqual(hit.state.trophies, { blue: 0, red: 3 });
  assert.equal(hit.state.stock.red.move, 1);
  assert.deepEqual(hit.state.result, { winner: 'red', reason: 'elimination' });
});

test('a bonus survives the automatic turn change and can be spent on a different robot', () => {
  const state = position([10, 25], [61], { 18: 'move' });
  const pickup = act(state, 'red0', 18).state;
  assert.equal(pickup.turn, 'blue');
  assert.equal(pickup.stock.red.move, 1);
  assert.equal(act(pickup, 'red1', 26, 'move'), null);
  const red = act(pickup, 'blue0', 60).state;
  const bonus = act(red, 'red1', 26, 'move').state;
  assert.equal(bonus.stock.red.move, 0);
  assert.equal(bonus.turn, 'red');
  assert.equal(act(bonus, 'red0', 19).state.turn, 'blue');
});

test('a missed bonus shot spends one charge and keeps the normal action open', () => {
  const state = position([10, 25], [18, 60], { 63: 'point' });
  state.stock.red.attack = 2;
  assert.equal(act(state, 'red0', 11, 'attack'), null);
  const miss = act(state, 'red0', 18, 'attack', () => .99).state;
  assert.equal(miss.stock.red.attack, 1);
  assert.equal(miss.turn, 'red');
  assert.equal(act(miss, 'red1', 26).state.turn, 'blue');
});

test('there are eight physical trophies and only one per pyramid', () => {
  const state = newGame();
  assert.equal(state.turn, 'red');
  assert.equal(Object.keys(state.artifacts).length, 8);
  for (const kind of ['move', 'attack', 'point']) {
    const sample = position([10], [60], { 18: kind });
    const pickup = act(sample, 'red0', 18).state;
    assert.deepEqual(pickup.trophies, { blue: 0, red: 1 });
    assert.equal(pickup.stock.red.move, Number(kind === 'move'));
    assert.equal(pickup.stock.red.attack, Number(kind === 'attack'));
  }
});
