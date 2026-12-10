import { ADJACENT, HIT_CHANCE, SIZE } from './rules.js';

const CELLS = SIZE ** 2;
const POSITIONS = CELLS ** 2;
const PLY_DISCOUNT = .97;
const duels = new Map();

function duelValue(values, phase, goal, us, them, to) {
  const reply = (1 - phase) * POSITIONS + them * CELLS;
  if (to === them) return HIT_CHANCE - (1 - HIT_CHANCE) * PLY_DISCOUNT * values[reply + us];
  if (to === goal) return 1;
  return -PLY_DISCOUNT * values[reply + to];
}

// A miss passes play with both robots still in place. Solve the discounted
// position values together so a certain raid outranks a possible capture.
export function duelPlan(goal, rivalGoal, us, them) {
  const name = `${goal}/${rivalGoal}`;
  let values = duels.get(name);
  if (!values) {
    values = new Float32Array(2 * POSITIONS);
    let next = new Float32Array(values.length);
    for (let round = 0; round < 128; round++) {
      let change = 0;
      for (const [phase, destination] of [goal, rivalGoal].entries()) {
        for (let from = 0; from < CELLS; from++) {
          for (let rival = 0; rival < CELLS; rival++) {
            if (from === rival) continue;
            const index = phase * POSITIONS + from * CELLS + rival;
            let best = -Infinity;
            for (const to of ADJACENT[from]) {
              best = Math.max(best, duelValue(values, phase, destination, from, rival, to));
            }
            next[index] = best;
            change = Math.max(change, Math.abs(best - values[index]));
          }
        }
      }
      [values, next] = [next, values];
      if (change < .001) break;
    }
    duels.set(name, values);
  }
  let score = -Infinity;
  let destination;
  for (const to of ADJACENT[us]) {
    const value = duelValue(values, 0, goal, us, them, to);
    if (value > score) { score = value; destination = to; }
  }
  return { score, to: destination };
}
