import { ADJACENT, SIZE } from './rules.js';

const CELLS = SIZE ** 2;
const duels = new Map();

// In a one-on-one race for the last cache, a position is just the pair of
// squares (side to move, opponent). Solve once for each possible finish square.
function duelTable(goal) {
  if (duels.has(goal)) return duels.get(goal);
  const values = new Int16Array(CELLS * CELLS);
  const remaining = new Uint8Array(values.length);
  const queue = [];
  for (let us = 0; us < CELLS; us++) {
    for (let them = 0; them < CELLS; them++) {
      if (us === them || us === goal || them === goal) continue;
      const key = us * CELLS + them;
      if (ADJACENT[us].includes(them) || ADJACENT[us].includes(goal)) {
        values[key] = 1;
        queue.push(key);
      } else {
        remaining[key] = ADJACENT[us].length;
      }
    }
  }

  // Propagate forced wins and losses in increasing distance from a finish.
  // Unresolved cycles have no forced winner under the game's repetition rules.
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    const us = Math.floor(key / CELLS);
    const them = key % CELLS;
    for (const previous of ADJACENT[them]) {
      if (previous === goal || previous === us) continue;
      const parent = previous * CELLS + us;
      if (values[parent]) continue;
      if (values[key] < 0) values[parent] = 1 - values[key];
      else if (--remaining[parent] === 0) values[parent] = -1 - values[key];
      else continue;
      queue.push(parent);
    }
  }
  duels.set(goal, values);
  return values;
}

export function duelDistance(goal, us, them) {
  return duelTable(goal)[us * CELLS + them];
}

export function duelStep(goal, us, them) {
  const values = duelTable(goal);
  const distance = values[us * CELLS + them];
  for (const to of ADJACENT[us]) {
    if (to === goal || to === them) return to;
    const reply = values[them * CELLS + to];
    if (distance === (reply ? -Math.sign(reply) - reply : 0)) return to;
  }
}
