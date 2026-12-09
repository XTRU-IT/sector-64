export const SIZE = 8;
export const TEAMS = {
  blue: { name: 'Кобальт' },
  red: { name: 'Магма' },
};
export const BASES = { blue: 7, red: 56 };
export const BONUSES = {
  move: { name: 'Дополнительный шаг', description: 'Этот робот может сделать ещё один шаг.' },
  attack: { name: 'Дополнительный выстрел', description: 'Этот робот может атаковать ещё раз.' },
  point: { name: 'Бонусный трофей', description: 'На базу отправляются два трофея.' },
};

export const BONUS_COUNTS = { move: 3, attack: 3, point: 2 };

const START = {
  blue: [5, 6, 13, 14, 15, 21, 22, 23],
  red: [40, 41, 42, 48, 49, 50, 57, 58],
};
const diagonal = [0, 9, 18, 27, 36, 45, 54, 63];
export const other = team => team === 'blue' ? 'red' : 'blue';
export const trophyValue = bonus => bonus === 'point' ? 2 : 1;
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

export function newGame(first = 'blue', random = Math.random) {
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
    bonus: null,
    result: null,
  };
}

function addActions(state, robot, actions) {
  if (robot.team !== state.turn || (state.bonus && state.bonus.id !== robot.id)) return;
  for (const to of ADJACENT[robot.index]) {
    const target = robotAt(state, to);
    if (target?.team === robot.team) continue;
    const kind = target ? 'attack' : 'move';
    if (!state.bonus || state.bonus.kind === kind) actions.push({ id: robot.id, to, kind });
  }
}

export function actionsFor(state, id) {
  const robot = state.robots.find(piece => piece.id === id);
  const actions = [];
  if (robot && !state.result) addActions(state, robot, actions);
  return actions;
}

export function allActions(state) {
  const actions = [];
  if (state.result) return actions;
  for (const robot of state.robots) addActions(state, robot, actions);
  return actions;
}

function canPlay(state) {
  return state.robots.some(robot => robot.team === state.turn &&
    ADJACENT[robot.index].some(cell => robotAt(state, cell)?.team !== state.turn));
}

function endTurn(state) {
  const next = { ...state, turn: other(state.turn), turnNumber: state.turnNumber + 1, bonus: null };
  if (canPlay(next)) return next;
  const afterPass = { ...next, turn: state.turn, turnNumber: next.turnNumber + 1 };
  return canPlay(afterPass) ? afterPass : { ...afterPass, result: { reason: 'draw' } };
}

export function skipBonus(state) {
  return state.bonus && !state.result ? endTurn(state) : state;
}

export function act(state, id, to) {
  const action = actionsFor(state, id).find(candidate => candidate.to === to);
  return action ? applyLegalAction(state, action, state.artifacts[to]) : null;
}

// A real move supplies the revealed bonus. Search supplies a possible public-deck outcome.
export function applyLegalAction(state, action, artifact) {
  const { id, to } = action;
  const attacker = state.robots.find(robot => robot.id === id);
  const target = robotAt(state, to);
  const team = state.turn;
  const enemy = other(team);
  const robots = state.robots.filter(robot => robot !== target)
    .map(robot => robot.id === id ? { ...robot, index: to } : robot);
  const next = { ...state, robots, bonus: null };
  const raided = to === raidGoal(state, team) ? state.trophies[enemy] : 0;
  let bonusUnavailable = false;
  if (artifact) {
    next.artifacts = { ...state.artifacts };
    delete next.artifacts[to];
    if (state.remainingBonuses) {
      next.remainingBonuses = { ...state.remainingBonuses, [artifact]: state.remainingBonuses[artifact] - 1 };
    }
    next.trophies = { ...state.trophies, [team]: state.trophies[team] + trophyValue(artifact) };
  }
  if (raided) {
    next.trophies = { ...next.trophies, [team]: next.trophies[team] + raided, [enemy]: 0 };
    next.result = { winner: team, reason: 'raid' };
  } else if (!robots.some(robot => robot.team === enemy)) {
    next.result = { winner: team, reason: 'elimination' };
  } else if (artifact && artifact !== 'point') {
    next.bonus = { id, kind: artifact };
    if (!actionsFor(next, id).length) {
      next.bonus = null;
      bonusUnavailable = true;
    }
  }
  return {
    state: next.result || next.bonus ? next : endTurn(next),
    event: { ...action, from: attacker.index, target, artifact, bonusUnavailable, raided, team },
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
    const marker = piece.team === 'red' ? 'r' : 'b';
    cells[piece.index] = state.bonus?.id === piece.id ? marker.toUpperCase() : marker;
  }
  const bag = state.remainingBonuses || BONUS_COUNTS;
  return cells.join('') + state.turn + (state.bonus?.kind || '') + '/'
    + bag.move + bag.attack + bag.point + '/' + state.trophies.blue + ',' + state.trophies.red;
}
