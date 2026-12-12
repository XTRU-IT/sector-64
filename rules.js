export const SIZE = 8;
export const TEAMS = {
  blue: { name: 'Кобальт' },
  red: { name: 'Магма' },
};
export const BASES = { blue: 7, red: 56 };
export const BONUSES = {
  move: 'Доп. ход',
  attack: 'Доп. выстрел',
};
const bonusKinds = Object.keys(BONUSES);

export const BONUS_COUNTS = { move: 3, attack: 3, point: 2 };
export const TROPHY_TOTAL = Object.values(BONUS_COUNTS).reduce((total, count) => total + count, 0);

const START = {
  blue: [5, 6, 13, 14, 15, 21, 22, 23],
  red: [40, 41, 42, 48, 49, 50, 57, 58],
};
const diagonal = [0, 9, 18, 27, 36, 45, 54, 63];
export const other = team => team === 'blue' ? 'red' : 'blue';
export const HIT_CHANCE = .5;
export const raidGoal = (state, team) => state.trophies[other(team)] ? BASES[other(team)] : null;
export const coordinate = index => `${'ABCDEFGH'[index % SIZE]}${Math.floor(index / SIZE) + 1}`;
export const robotAt = (state, index) => state.robots.find(robot => robot.index === index);

export function neighbors(index) {
  const x = index % SIZE;
  const y = Math.floor(index / SIZE);
  return [
    x > 0 ? index - 1 : -1,
    x < SIZE - 1 ? index + 1 : -1,
    y > 0 ? index - SIZE : -1,
    y < SIZE - 1 ? index + SIZE : -1,
  ].filter(cell => cell !== -1);
}

export const ADJACENT = Array.from({ length: SIZE ** 2 }, (_, index) => neighbors(index));

export function newGame(first = 'red', random = Math.random) {
  const bonuses = Object.entries(BONUS_COUNTS).flatMap(([kind, count]) => Array(count).fill(kind));
  for (let i = bonuses.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [bonuses[i], bonuses[j]] = [bonuses[j], bonuses[i]];
  }
  return {
    robots: Object.entries(START).flatMap(([team, cells]) =>
      cells.map((index, i) => ({ id: `${team}-${i + 1}`, team, index }))),
    artifacts: Object.fromEntries(diagonal.map((cell, i) => [cell, bonuses[i]])),
    remainingBonuses: { ...BONUS_COUNTS },
    trophies: { blue: 0, red: 0 },
    turn: first,
    turnNumber: 1,
    stock: { blue: { move: 0, attack: 0 }, red: { move: 0, attack: 0 } },
    result: null,
  };
}

function addActions(state, robot, actions, bonus) {
  if (robot.team !== state.turn) return;
  for (const to of ADJACENT[robot.index]) {
    const target = robotAt(state, to);
    if (target?.team === robot.team) continue;
    const kind = target ? 'attack' : 'move';
    if (!bonus || kind === bonus) actions.push({ id: robot.id, to, kind, ...(bonus && { bonus }) });
  }
}

export function actionsFor(state, id, bonus = null) {
  const actions = [];
  if (state.result || (bonus && !state.stock[state.turn][bonus])) return actions;
  const robot = state.robots.find(piece => piece.id === id);
  if (robot) addActions(state, robot, actions, bonus);
  return actions;
}

export function allActions(state) {
  const actions = [];
  if (state.result) return actions;
  const stock = state.stock[state.turn];
  for (const robot of state.robots) {
    if (robot.team !== state.turn) continue;
    addActions(state, robot, actions, null);
    for (const bonus of bonusKinds) {
      if (stock[bonus]) addActions(state, robot, actions, bonus);
    }
  }
  return actions;
}

export function canUseBonus(state, kind) {
  if (state.result || !state.stock[state.turn][kind]) return false;
  return state.robots.some(piece => piece.team === state.turn && ADJACENT[piece.index].some(cell => {
    const target = robotAt(state, cell);
    return kind === 'move' ? !target : target && target.team !== state.turn;
  }));
}

function canPlay(state) {
  return state.robots.some(robot => robot.team === state.turn &&
    ADJACENT[robot.index].some(cell => robotAt(state, cell)?.team !== state.turn));
}

export function resumePosition(state) {
  if (state.result) return state;
  const winner = Object.keys(TEAMS).find(team => state.trophies[team] === TROPHY_TOTAL);
  if (winner) return { ...state, result: { winner, reason: 'trophies' } };
  // Older saves could pause after the ordinary action with a bonus still available.
  return state.played ? skipTurn(state) : state;
}

export function skipTurn(state) {
  if (state.result) return state;
  const { played, ...position } = state;
  const next = { ...position, turn: other(state.turn), turnNumber: state.turnNumber + 1 };
  if (canPlay(next)) return next;
  const afterPass = { ...next, turn: state.turn, turnNumber: next.turnNumber + 1 };
  return canPlay(afterPass) ? afterPass : { ...afterPass, result: { reason: 'draw' } };
}

export function act(state, id, to, bonus = null, random = Math.random) {
  const action = actionsFor(state, id, bonus).find(candidate => candidate.to === to);
  if (!action) return null;
  const missed = action.kind === 'attack' && random() >= HIT_CHANCE;
  return applyLegalAction(state, action, state.artifacts[to], missed);
}

// Search passes each possible public-deck outcome and both outcomes of a shot.
export function applyLegalAction(state, action, artifact, missed = false) {
  const { id, to, bonus } = action;
  const attacker = state.robots.find(robot => robot.id === id);
  const target = robotAt(state, to);
  const team = state.turn;
  const enemy = other(team);
  const next = { ...state };
  let raided = 0;
  const pickup = missed ? undefined : artifact;
  const pickupBonus = pickup && Object.hasOwn(BONUSES, pickup);
  if (bonus || pickupBonus) {
    const stock = { ...state.stock[team] };
    if (bonus) stock[bonus]--;
    if (pickupBonus) stock[pickup]++;
    next.stock = { ...state.stock, [team]: stock };
  }
  if (!missed) {
    next.robots = state.robots.filter(robot => robot !== target)
      .map(robot => robot.id === id ? { ...robot, index: to } : robot);
    raided = to === raidGoal(state, team) ? state.trophies[enemy] : 0;
    if (pickup) {
      next.artifacts = { ...state.artifacts };
      delete next.artifacts[to];
      next.remainingBonuses = { ...state.remainingBonuses, [pickup]: state.remainingBonuses[pickup] - 1 };
      next.trophies = { ...state.trophies, [team]: state.trophies[team] + 1 };
    }
    if (raided) {
      next.trophies = { ...next.trophies, [team]: next.trophies[team] + raided, [enemy]: 0 };
    }
    if (next.trophies[team] === TROPHY_TOTAL) {
      next.result = { winner: team, reason: 'trophies' };
    } else if (!next.robots.some(robot => robot.team === enemy)) {
      next.result = { winner: team, reason: 'elimination' };
    }
  }
  return {
    state: next.result || bonus ? next : skipTurn(next),
    event: { ...action, from: attacker.index, target, artifact: pickup, missed, raided, team },
  };
}

// Both players see the cache locations and the contents of the original bag.
// Only revealed draws are deducted from the public inventory.
export function publicPosition(state) {
  const locations = Object.keys(state.artifacts).map(cell => [cell, true]);
  return { ...state, artifacts: Object.fromEntries(locations) };
}

export function positionKey(state) {
  const cells = Array(SIZE ** 2).fill('.');
  for (const cell in state.artifacts) cells[cell] = '*';
  for (const piece of state.robots) {
    cells[piece.index] = piece.team === 'red' ? 'r' : 'b';
  }
  const bag = state.remainingBonuses || BONUS_COUNTS;
  const { blue, red } = state.stock;
  return `${cells.join('')}/${state.turn}/${bag.move}${bag.attack}${bag.point}`
    + `/${state.trophies.blue},${state.trophies.red}/${blue.move}${blue.attack}${red.move}${red.attack}`;
}
