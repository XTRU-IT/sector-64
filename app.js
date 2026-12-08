import {
  act, actionsFor, allActions, BONUSES, botAction, coordinate,
  newGame, robotAt, SIZE, skipBonus, TEAMS,
} from './game.js';

const ICONS = {
  brand: '<path d="M12 2.5 21 7v10l-9 4.5L3 17V7l9-4.5Z"/><path d="m3 7 9 5 9-5M12 12v9.5M7.5 4.8l9 5v4.7"/>',
  book: '<path d="M12 6a6 6 0 0 0-5-2H3v14h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4V4h-4a6 6 0 0 0-5 2Zm0 0v14"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1.5 7.5M4 4v6h6"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1M16 5a3 3 0 0 1 0 6m5 8v-1a4 4 0 0 0-3-4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/>',
  activity: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="2"/>',
  relic: '<path d="m12 2 8 10-8 10-8-10 8-10Z"/><path d="m12 6 4.5 6-4.5 6-4.5-6 4.5-6Z"/>',
  log: '<path d="M8 5h12M8 12h12M8 19h12M4 5h.01M4 12h.01M4 19h.01"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  trophy: '<path d="M7 3h10v7a5 5 0 0 1-10 0V3Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 4v5m-4 1h8"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

const byId = id => document.getElementById(id);
const board = byId('board');
const objects = byId('objects');
const effects = byId('effects');
const resultPanel = byId('result');
const turnPanel = byId('turn-panel');
const battleLog = byId('battle-log');
const notice = byId('notice');
const newDialog = byId('new-dialog');
const rulesDialog = byId('rules-dialog');
const newForm = byId('new-form');
const skipButton = byId('skip-button');
const artifactSlots = byId('artifact-track').querySelectorAll('i');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let state = newGame();
let mode = 'local';
let nextLocalFirst = 'red';
let selected = null;
let locked = false;
let generation = 0;
let botTimer;
let noticeTimer;
let log = [];
let focusedIndex = 5;

const tokens = new Map();
const relics = new Map();
const homeZones = new Map(state.robots.map(robot => [robot.index, robot.team]));
const cells = Array.from({ length: SIZE ** 2 }, (_, index) => {
  const button = document.createElement('button');
  const light = (index % SIZE + Math.floor(index / SIZE)) % 2 === 0;
  button.type = 'button';
  button.className = `cell${light ? ' light' : ''}`;
  if (homeZones.has(index)) button.classList.add(`${homeZones.get(index)}-home`);
  button.dataset.index = index;
  board.append(button);
  return button;
});

function place(node, index) {
  node.style.setProperty('--x', index % SIZE);
  node.style.setProperty('--y', Math.floor(index / SIZE));
}

function sprite(team) {
  return `<img src="./assets/${team}.webp" alt="" draggable="false">`;
}

function populateObjects() {
  tokens.clear();
  relics.clear();
  objects.replaceChildren();
  for (const cell of Object.keys(state.artifacts)) {
    const relic = document.createElement('div');
    relic.className = 'relic';
    relic.innerHTML = '<div class="crystal"><i></i></div>';
    place(relic, Number(cell));
    relics.set(Number(cell), relic);
    objects.append(relic);
  }
  for (const robot of state.robots) {
    const token = document.createElement('div');
    token.className = `token ${robot.team}`;
    token.dataset.id = robot.id;
    token.innerHTML = `<div class="piece">${sprite(robot.team)}</div>`;
    place(token, robot.index);
    tokens.set(robot.id, token);
    objects.append(token);
  }
}

function botTurn() {
  return mode === 'bot' && state.turn === 'red' && !state.result;
}

function renderBoard() {
  const inputAllowed = !locked && !botTurn() && !state.result;
  const options = new Map(inputAllowed ? actionsFor(state, selected).map(action => [action.to, action.kind]) : []);
  const available = new Set(inputAllowed ? allActions(state).map(action => action.id) : []);
  for (const [index, cell] of cells.entries()) {
    const robot = robotAt(state, index);
    const artifact = Object.hasOwn(state.artifacts, index);
    const current = Boolean(robot && robot.id === selected);
    const canSelect = robot && available.has(robot.id);
    const action = options.get(index);
    cell.classList.toggle('ready', Boolean(canSelect));
    cell.classList.toggle('selected', current);
    cell.classList.toggle('blue', current && robot.team === 'blue');
    cell.classList.toggle('red', current && robot.team === 'red');
    cell.classList.toggle('valid', Boolean(action));
    cell.classList.toggle('attack-cell', action === 'attack');
    cell.classList.toggle('relic-cell', artifact);
    const labels = [coordinate(index)];
    if (robot) labels.push(`${TEAMS[robot.team].name}, робот ${robot.id.split('-')[1]}`);
    if (artifact) labels.push('артефакт');
    if (current) labels.push('выбран');
    if (action) labels.push(action === 'attack' ? 'атаковать' : 'переместиться');
    cell.setAttribute('aria-label', labels.join(', '));
    cell.tabIndex = index === focusedIndex && !state.result ? 0 : -1;
  }
  for (const [id, token] of tokens) token.classList.toggle('selected', id === selected);
}

function pluralPoints(score) {
  if (score === 1) return '1 очко';
  return `${score} ${score >= 2 && score <= 4 ? 'очка' : 'очков'}`;
}

function renderSidebar() {
  const { turn, turnNumber, result, bonus } = state;
  const team = TEAMS[turn];
  turnPanel.className = `panel turn-panel ${result?.reason === 'draw' ? 'neutral' : turn}`;
  byId('turn-label').textContent = result ? 'ПАРТИЯ ОКОНЧЕНА' : `ХОД ${String(turnNumber).padStart(2, '0')}${bonus ? ' / БОНУС' : ''}`;
  byId('turn-title').textContent = result?.reason === 'draw' ? 'Ничья' : team.name;
  let hint = `Выберите ${turn === 'blue' ? 'синего' : 'красного'} робота на поле.`;
  if (selected) hint = 'Выберите подсвеченную клетку.';
  if (bonus) hint = BONUSES[bonus.kind].description;
  if (botTurn()) hint = 'Бот выбирает действие…';
  if (result) {
    hint = {
      draw: 'У отрядов нет доступных действий.',
      elimination: 'Вражеский отряд уничтожен.',
      artifacts: 'Последний артефакт собран.',
    }[result.reason];
  }
  byId('turn-hint').textContent = hint;
  skipButton.hidden = !bonus || botTurn() || Boolean(result);
  skipButton.disabled = locked;

  byId('teams').innerHTML = Object.entries(TEAMS).map(([id, details]) => {
    const alive = state.robots.filter(robot => robot.team === id).length;
    const segments = Array.from({ length: 8 }, (_, i) => `<i class="${i < alive ? 'alive' : ''}"></i>`).join('');
    return `<div class="team-line ${id}${id === turn && !result ? ' current' : ''}">
      <div class="avatar">${sprite(id)}</div>
      <div><strong class="team-name">${details.name}</strong><div class="team-segments" aria-hidden="true">${segments}</div></div>
      <div class="team-numbers"><strong aria-label="Роботов: ${alive} из 8">${alive}<span> / 8</span></strong><small title="Артефактов собрано: ${state.collected[id]}">${pluralPoints(state.scores[id])}</small></div>
    </div>`;
  }).join('');

  const remaining = Object.keys(state.artifacts).length;
  byId('artifact-count').textContent = `${remaining} / 8`;
  byId('artifact-count').setAttribute('aria-label', `На поле осталось ${remaining} из 8 артефактов`);
  artifactSlots.forEach((slot, index) => slot.classList.toggle('remaining', index < remaining));
}

function renderLog() {
  byId('log-count').textContent = String(log.length).padStart(2, '0');
  battleLog.innerHTML = log.map(entry => `<li><span class="${entry.team ?? ''}">${icon(entry.icon)}</span><div>${entry.text}</div></li>`).join('');
  battleLog.scrollTop = 0;
}

function renderResult() {
  const { result } = state;
  resultPanel.hidden = !result;
  resultPanel.replaceChildren();
  if (!result) return;
  const card = document.createElement('div');
  card.className = `result-card ${result.winner ?? ''}`;
  const headline = result.winner ? `Победа отряда «${TEAMS[result.winner].name}»` : 'Ничья';
  card.innerHTML = `${icon('trophy')}<h2>${headline}</h2><p>${byId('turn-hint').textContent}</p>
    <button class="button button-primary" type="button">Новая игра</button><button class="button button-ghost" type="button">Осмотреть поле</button>`;
  const [restart, view] = card.querySelectorAll('button');
  restart.addEventListener('click', openNew);
  view.addEventListener('click', () => {
    resultPanel.hidden = true;
    byId('new-button').focus();
  });
  resultPanel.append(card);
  if (!document.querySelector('dialog[open]')) restart.focus({ preventScroll: true });
}

function announce(text) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  if (text) noticeTimer = setTimeout(() => { notice.textContent = ''; }, 2500);
}

function animate(event) {
  const { id, kind, from, to, target, artifact, team } = event;
  const token = tokens.get(id);
  const isAttack = kind === 'attack';
  token.classList.add(isAttack ? 'charging' : 'moving');
  place(token, to);
  setTimeout(() => {
    token.classList.remove('moving', 'charging');
  }, reducedMotion.matches ? 0 : isAttack ? 270 : 230);
  const nodes = [];
  if (isAttack) {
    const defeated = tokens.get(target.id);
    defeated.classList.add('captured');
    nodes.push(defeated);
    tokens.delete(target.id);

    const beam = document.createElement('div');
    beam.className = `beam ${team}`;
    const angle = to === from + 1 ? 0 : to === from - 1 ? 180 : to > from ? 90 : -90;
    beam.style.setProperty('--angle', `${angle}deg`);
    place(beam, from);
    effects.append(beam);
    nodes.push(beam);
  }
  if (artifact) {
    const relic = relics.get(to);
    relic.classList.add('collected');
    relics.delete(to);
    nodes.push(relic);
  }
  if (isAttack || artifact) {
    const burst = document.createElement('div');
    burst.className = `burst${isAttack ? ' hit' : ''}`;
    burst.innerHTML = '<i></i>';
    for (let i = 0; i < 6; i++) {
      const spark = document.createElement('em');
      spark.style.setProperty('--angle', `${i * 60 + 15}deg`);
      burst.append(spark);
    }
    if (artifact) {
      const points = document.createElement('b');
      points.textContent = artifact === 'point' ? '+2' : '+1';
      burst.append(points);
    }
    place(burst, to);
    effects.append(burst);
    nodes.push(burst);
  }
  setTimeout(() => nodes.forEach(node => node.remove()), reducedMotion.matches ? 0 : 765);
}

function recordAction(event) {
  const { kind, from, to, team, artifact, bonusUnavailable } = event;
  const teamName = `«${TEAMS[team].name}»`;
  const entry = kind === 'attack'
    ? `${teamName} уничтожает робота на <strong>${coordinate(to)}</strong>.`
    : `${teamName} перемещается с <strong>${coordinate(from)}</strong> на <strong>${coordinate(to)}</strong>.`;
  if (artifact) {
    const note = bonusUnavailable ? ' Бонусное действие недоступно.' : '';
    log.unshift({ team, icon: 'relic', text: `${teamName}, <strong>${coordinate(to)}</strong> — ${BONUSES[artifact].name.toLowerCase()}.${note}` });
  } else {
    log.unshift({ team, icon: kind === 'attack' ? 'target' : 'arrow', text: entry });
  }
}

function scheduleBot() {
  clearTimeout(botTimer);
  if (locked || !botTurn() || document.querySelector('dialog[open]')) return;
  botTimer = setTimeout(() => {
    if (locked || !botTurn() || document.querySelector('dialog[open]')) return;
    const action = botAction(state);
    if (action) perform(action.id, action.to);
  }, reducedMotion.matches ? 160 : 510);
}

function perform(id, to) {
  if (locked) return;
  const update = act(state, id, to);
  if (!update) return;
  const currentGame = generation;
  const keyboardOnBoard = board.contains(document.activeElement);
  state = update.state;
  const { event } = update;
  selected = state.bonus?.id ?? null;
  focusedIndex = to;
  locked = true;
  renderBoard();
  animate(event);
  skipButton.disabled = true;
  if (keyboardOnBoard && !state.result) cells[to].focus({ preventScroll: true });
  setTimeout(() => {
    if (currentGame !== generation) return;
    locked = false;
    recordAction(event);
    renderBoard();
    renderSidebar();
    renderLog();
    if (event.artifact) {
      const name = BONUSES[event.artifact].name;
      announce(event.bonusUnavailable ? `${name}. Бонусное действие недоступно.` : name);
    }
    if (state.result) renderResult();
    scheduleBot();
  }, reducedMotion.matches ? 0 : event.kind === 'attack' ? 350 : 248);
}

function clickCell(index) {
  if (locked || botTurn() || state.result) return;
  const action = actionsFor(state, selected).find(option => option.to === index);
  if (action) {
    perform(selected, index);
    return;
  }
  if (state.bonus) return;
  const robot = robotAt(state, index);
  if (robot?.id === selected || !robot) selected = null;
  else if (robot.team === state.turn && actionsFor(state, robot.id).length) selected = robot.id;
  renderBoard();
  renderSidebar();
}

board.addEventListener('click', event => {
  const cell = event.target.closest('.cell');
  if (cell) clickCell(Number(cell.dataset.index));
});
board.addEventListener('focusin', event => {
  if (!event.target.classList.contains('cell')) return;
  cells[focusedIndex].tabIndex = -1;
  focusedIndex = Number(event.target.dataset.index);
  if (!state.result) event.target.tabIndex = 0;
});
board.addEventListener('keydown', event => {
  const index = Number(event.target.dataset.index);
  if (event.key === 'Escape' && selected && !state.bonus && !locked) {
    selected = null;
    renderBoard();
    renderSidebar();
    return;
  }
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  if ((offset === -1 && index % SIZE === 0) || (offset === 1 && index % SIZE === SIZE - 1)) return;
  cells[index + offset]?.focus();
});

skipButton.addEventListener('click', () => {
  if (locked || !state.bonus || botTurn()) return;
  log.unshift({ team: state.turn, icon: 'arrow', text: `«${TEAMS[state.turn].name}» пропускает бонусное действие.` });
  state = skipBonus(state);
  selected = null;
  renderBoard();
  renderSidebar();
  renderLog();
  renderResult();
  if (!state.result) cells[focusedIndex].focus({ preventScroll: true });
  scheduleBot();
});

function openNew() {
  newForm.elements.mode.value = mode;
  newDialog.showModal();
}
byId('rules-button').addEventListener('click', () => rulesDialog.showModal());
byId('new-button').addEventListener('click', openNew);
byId('mode-button').addEventListener('click', openNew);
byId('cancel-new').addEventListener('click', () => newDialog.close());
rulesDialog.addEventListener('close', scheduleBot);
newDialog.addEventListener('close', scheduleBot);
newForm.addEventListener('submit', event => {
  event.preventDefault();
  mode = newForm.elements.mode.value;
  byId('mode-label').textContent = mode === 'bot' ? 'Против бота' : 'Два игрока';
  const first = mode === 'bot' ? 'blue' : nextLocalFirst;
  if (mode === 'local') nextLocalFirst = first === 'blue' ? 'red' : 'blue';
  newDialog.close();
  start(first);
});

function start(first) {
  generation++;
  clearTimeout(botTimer);
  announce('');
  state = newGame(first);
  focusedIndex = first === 'blue' ? 5 : 40;
  locked = false;
  selected = null;
  log = [{ icon: 'grid', text: 'Команды заняли стартовые позиции.' }];
  effects.replaceChildren();
  populateObjects();
  renderBoard();
  renderSidebar();
  renderLog();
  renderResult();
}
start('blue');
