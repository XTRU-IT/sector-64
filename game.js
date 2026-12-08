export const SIZE = 8;
export const TEAMS = {
  blue: { name: 'Кобальт' },
  red: { name: 'Магма' },
};
export const BONUSES = {
  move: { name: 'Дополнительный шаг', description: 'Этот робот может сделать ещё один шаг.' },
  attack: { name: 'Дополнительный выстрел', description: 'Этот робот может атаковать ещё раз.' },
  point: { name: 'Бонусное очко', description: 'Команда получает 2 очка за этот артефакт.' },
};

const START = {
  blue: [5, 6, 13, 14, 15, 21, 22, 23],
  red: [40, 41, 42, 48, 49, 50, 57, 58],
};
const diagonal = [0, 9, 18, 27, 36, 45, 54, 63];
const other = team => team === 'blue' ? 'red' : 'blue';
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

export function newGame(first = 'blue', random = Math.random) {
  const bonuses = ['move', 'move', 'move', 'attack', 'attack', 'attack', 'point', 'point'];
  for (let i = bonuses.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [bonuses[i], bonuses[j]] = [bonuses[j], bonuses[i]];
  }
  return {
    robots: Object.entries(START).flatMap(([team, cells]) =>
      cells.map((index, i) => ({ id: `${team}-${i + 1}`, team, index }))),
    artifacts: Object.fromEntries(diagonal.map((cell, i) => [cell, bonuses[i]])),
    scores: { blue: 0, red: 0 },
    collected: { blue: 0, red: 0 },
    turn: first,
    turnNumber: 1,
    bonus: null,
    result: null,
  };
}

export function actionsFor(state, id) {
  const robot = state.robots.find(piece => piece.id === id);
  if (!robot || state.result || robot.team !== state.turn ||
      (state.bonus && state.bonus.id !== id)) return [];
  return neighbors(robot.index).flatMap(to => {
    const target = robotAt(state, to);
    if (target?.team === robot.team) return [];
    const kind = target ? 'attack' : 'move';
    return state.bonus && state.bonus.kind !== kind ? [] : [{ id, to, kind }];
  });
}

export function allActions(state) {
  return state.robots.flatMap(robot => actionsFor(state, robot.id));
}

function endTurn(state) {
  const next = { ...state, turn: other(state.turn), turnNumber: state.turnNumber + 1, bonus: null };
  if (allActions(next).length) return next;
  const afterPass = { ...next, turn: state.turn, turnNumber: next.turnNumber + 1 };
  return allActions(afterPass).length ? afterPass : { ...afterPass, result: { reason: 'draw' } };
}

export function skipBonus(state) {
  return state.bonus && !state.result ? endTurn(state) : state;
}

export function act(state, id, to) {
  const action = actionsFor(state, id).find(candidate => candidate.to === to);
  if (!action) return null;
  const attacker = state.robots.find(robot => robot.id === id);
  const target = robotAt(state, to);
  const artifact = state.artifacts[to];
  const robots = state.robots.filter(robot => robot !== target)
    .map(robot => robot.id === id ? { ...robot, index: to } : robot);
  const next = { ...state, robots, bonus: null };
  let bonusUnavailable = false;
  if (artifact) {
    next.artifacts = { ...state.artifacts };
    delete next.artifacts[to];
    next.scores = { ...state.scores, [state.turn]: state.scores[state.turn] + (artifact === 'point' ? 2 : 1) };
    next.collected = { ...state.collected, [state.turn]: state.collected[state.turn] + 1 };
  }
  if (!robots.some(robot => robot.team !== state.turn)) {
    next.result = { winner: state.turn, reason: 'elimination' };
  } else if (Object.keys(next.artifacts).length === 0) {
    next.result = { winner: state.turn, reason: 'artifacts' };
  } else if (artifact && artifact !== 'point') {
    next.bonus = { id, kind: artifact };
    if (!actionsFor(next, id).length) {
      next.bonus = null;
      bonusUnavailable = true;
    }
  }
  return {
    state: next.result || next.bonus ? next : endTurn(next),
    event: { ...action, from: attacker.index, target, artifact, bonusUnavailable, team: state.turn },
  };
}

function distance(a, b) {
  return Math.abs(a % SIZE - b % SIZE) + Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE));
}

export function botAction(state, random = Math.random) {
  const enemies = state.robots.filter(robot => robot.team !== state.turn);
  const relics = Object.keys(state.artifacts).map(Number);
  let best = null;
  let bestScore = -Infinity;
  for (const action of allActions(state)) {
    const robot = state.robots.find(piece => piece.id === action.id);
    const target = robotAt(state, action.to);
    const threats = enemies.filter(enemy => enemy !== target && distance(action.to, enemy.index) === 1).length;
    const goalDistance = index => Math.min(...relics.map(relic => distance(index, relic)));
    // Choose by visible board information. The bot does not use a cache's hidden bonus.
    const artifact = Object.hasOwn(state.artifacts, action.to);
    const immediateWin = (target && enemies.length === 1) || (artifact && relics.length === 1);
    const score = (immediateWin ? 100 : 0) + (target ? 9 : 0) + (artifact ? 8 : 0) -
      threats * 5 + (goalDistance(robot.index) - goalDistance(action.to)) * 1.5 -
      goalDistance(action.to) * .28 + random() * .65;
    if (score > bestScore) {
      best = action;
      bestScore = score;
    }
  }
  return best;
}
