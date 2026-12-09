import { ADJACENT, SIZE } from './rules.js';

const CELLS = SIZE ** 2;
const POSITIONS = CELLS ** 2;
const duels = new Map();

// With no artifacts and one robot on each side, solve the two alternating
// races together. A side can win by capturing or reaching its active base goal.
function duelTable(goal, rivalGoal) {
  const name = goal + '/' + rivalGoal;
  if (duels.has(name)) return duels.get(name);
  const values = new Int16Array(2 * POSITIONS);
  const remaining = new Uint8Array(values.length);
  const queue = [];
  for (const [phase, destination] of [goal, rivalGoal].entries()) {
    for (let us = 0; us < CELLS; us++) {
      for (let them = 0; them < CELLS; them++) {
        if (us === them) continue;
        const key = phase * POSITIONS + us * CELLS + them;
        const exits = ADJACENT[us];
        if (exits.includes(them) || exits.includes(destination)) {
          values[key] = 1;
          queue.push(key);
        } else {
          remaining[key] = exits.length;
        }
      }
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    const phase = Math.floor(key / POSITIONS);
    const us = Math.floor((key % POSITIONS) / CELLS);
    const them = key % CELLS;
    for (const previous of ADJACENT[them]) {
      if (previous === us) continue;
      const parent = (1 - phase) * POSITIONS + previous * CELLS + us;
      if (values[parent]) continue;
      if (values[key] < 0) values[parent] = 1 - values[key];
      else if (--remaining[parent] === 0) values[parent] = -1 - values[key];
      else continue;
      queue.push(parent);
    }
  }
  duels.set(name, values);
  return values;
}

export function duelDistance(goal, rivalGoal, us, them) {
  return duelTable(goal, rivalGoal)[us * CELLS + them];
}

export function duelStep(goal, rivalGoal, us, them) {
  const values = duelTable(goal, rivalGoal);
  const distance = values[us * CELLS + them];
  for (const to of ADJACENT[us]) {
    if (to === goal || to === them) return to;
    const reply = values[POSITIONS + them * CELLS + to];
    if (distance === (reply ? -Math.sign(reply) - reply : 0)) return to;
  }
}
