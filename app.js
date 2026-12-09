import {
  act, actionsFor, allActions, coordinate, positionKey, publicPosition,
  newGame, robotAt, SIZE, skipBonus, TEAMS,
} from './rules.js';
import { botAction } from './bot.js';

const ICONS = {
  brand: '<path d="M12 2.5 21 7v10l-9 4.5L3 17V7l9-4.5Z"/><path d="m3 7 9 5 9-5M12 12v9.5M7.5 4.8l9 5v4.7"/>',
  book: '<path d="M12 6a6 6 0 0 0-5-2H3v14h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4V4h-4a6 6 0 0 0-5 2Zm0 0v14"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1.5 7.5M4 4v6h6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="2"/>',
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
const logDialog = byId('log-dialog');
const menuDialog = byId('menu-dialog');
const mobileMenuSummary = byId('mobile-menu-summary');
const boardSummary = document.querySelector('.summary-panel');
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
let botWorker;
let workerUnavailable = false;
let pendingBot = null;
let botRequest = 0;
const recentPositions = [];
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
    relic.innerHTML = '<div class="crystal"></div>';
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
  const last = log.find(entry => entry.to !== undefined);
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
    cell.classList.toggle('last-from', index === last?.from);
    cell.classList.toggle('last-to', index === last?.to);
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

const resultReasons = {
  draw: 'У отрядов нет доступных действий.',
  elimination: 'Вражеский отряд уничтожен.',
  artifacts: 'Последний артефакт собран.',
};

function resultTitle(result) {
  return result.winner ? `Победа отряда «${TEAMS[result.winner].name}»` : 'Ничья';
}

function renderTurn(blocked = null) {
  const { turn, turnNumber, result, bonus } = state;
  turnPanel.className = `panel turn-panel ${result ? result.winner ?? 'neutral' : turn}`;
  byId('turn-badge').textContent = result && !result.winner ? 'Ничья' : TEAMS[result?.winner ?? turn].name;
  byId('turn-label').textContent = result ? 'Партия окончена' :
    `Ход ${String(turnNumber).padStart(2, '0')} · ${TEAMS[turn].name}`;
  let title = 'Выберите робота';
  let hint = '';
  if (selected) {
    const cell = coordinate(state.robots.find(robot => robot.id === selected).index);
    const kinds = new Set(actionsFor(state, selected).map(action => action.kind));
    if (bonus?.kind === 'move') title = `Ещё шаг с ${cell}`;
    else if (bonus?.kind === 'attack') title = `Выстрел с ${cell}`;
    else if (!kinds.has('attack')) title = `Шаг с ${cell}`;
    else if (!kinds.has('move')) title = `Атака с ${cell}`;
    else title = `${cell} · шаг или атака`;
  }
  if (blocked !== null) {
    title = `${coordinate(blocked)} · нет хода`;
    hint = 'Выберите другого робота.';
  }
  if (botTurn()) title = 'Бот выбирает действие…';
  if (result) {
    title = resultTitle(result);
    hint = resultReasons[result.reason];
  }
  byId('turn-title').textContent = title;
  byId('turn-hint').textContent = hint;
  byId('turn-hint').hidden = !hint;
  skipButton.hidden = !bonus || botTurn() || Boolean(result);
  skipButton.disabled = locked;
}

function renderSummary() {
  byId('teams').innerHTML = Object.entries(TEAMS).map(([id, details]) => {
    const alive = state.robots.filter(robot => robot.team === id).length;
    return `<tr class="${id}${id === state.turn && !state.result ? ' current' : ''}">
      <th scope="row">${details.name}</th><td>${alive}</td><td>${state.collected[id]}</td><td>${state.scores[id]}</td>
    </tr>`;
  }).join('');

  const remaining = Object.keys(state.artifacts);
  byId('artifact-count').textContent = `${remaining.length} / ${artifactSlots.length}`;
  byId('artifact-count').setAttribute('aria-label', `На поле осталось ${remaining.length} из ${artifactSlots.length} артефактов`);
  artifactSlots.forEach((slot, index) => slot.classList.toggle('remaining', index < remaining.length));
  byId('match-goal').textContent = remaining.length === 1 && !state.result
    ? `Последний артефакт на ${coordinate(Number(remaining[0]))}. Взятие принесёт победу.`
    : 'Заберите последний артефакт или уничтожьте вражеский отряд.';
  if (menuDialog.open) renderMenuSummary();
}

function renderMenuSummary() {
  const copy = document.createDocumentFragment();
  for (const child of boardSummary.children) copy.append(child.cloneNode(true));
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
  mobileMenuSummary.replaceChildren(copy);
}

function eventContent(entry) {
  return `<strong class="${entry.team ?? ''}">${entry.title}</strong>${entry.detail ? `<span>${entry.detail}</span>` : ''}`;
}

function eventRow(entry) {
  return `<li><span class="event-turn">${entry.turn ? String(entry.turn).padStart(2, '0') : ''}</span><div>${eventContent(entry)}</div></li>`;
}

function renderLog() {
  byId('latest-event').innerHTML = eventContent(log[0]);
  byId('recent-events').innerHTML = log.slice(1, 3).map(eventRow).join('');
  if (logDialog.open) renderHistory();
}

function renderHistory() {
  battleLog.innerHTML = log.map(eventRow).join('');
}

function renderResult() {
  const { result } = state;
  resultPanel.hidden = !result;
  resultPanel.replaceChildren();
  if (!result) return;
  const card = document.createElement('div');
  card.className = `result-card ${result.winner ?? ''}`;
  const headline = resultTitle(result);
  card.innerHTML = `${icon('trophy')}<h2>${headline}</h2><p>${resultReasons[result.reason]}</p>
    <button class="button button-primary" type="button">Новая игра</button><button class="button button-ghost" type="button">Осмотреть поле</button>`;
  const [restart, view] = card.querySelectorAll('button');
  restart.addEventListener('click', openNew);
  view.addEventListener('click', () => {
    resultPanel.hidden = true;
    byId('turn-title').focus({ preventScroll: true });
  });
  resultPanel.append(card);
  if (!document.querySelector('dialog[open]')) restart.focus({ preventScroll: true });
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

function recordAction(event, turn, wasBonus) {
  const { kind, from, to, target, team, artifact, bonusUnavailable } = event;
  const title = `${TEAMS[team].name} · ${coordinate(from)} → ${coordinate(to)}`;
  const details = [];
  if (kind === 'attack') details.push(`Робот отряда «${TEAMS[target.team].name}» уничтожен`);
  if (artifact) {
    const reward = artifact === 'point' ? 2 : 1;
    details.push(`+${pluralPoints(reward)}`);
    if (artifact !== 'point' && !state.result) {
      const action = artifact === 'move' ? 'Шаг' : 'Выстрел';
      details.push(bonusUnavailable ? `${action} недоступен` :
        artifact === 'move' ? 'ещё шаг' : 'ещё выстрел');
    }
  }
  if (wasBonus) details.push(kind === 'attack' ? 'Бонусный выстрел' : 'Бонусный шаг');
  log.unshift({ team, turn, from, to, title, detail: details.join(' · ') });
}

function rememberPosition() {
  if (mode !== 'bot') return;
  recentPositions.push(positionKey(state));
  if (recentPositions.length > 32) recentPositions.shift();
}

function botCanAct() {
  return !locked && botTurn() && !document.querySelector('dialog[open]');
}

function receiveBotMove(id, action) {
  if (pendingBot?.id !== id) return;
  const samePosition = pendingBot.position === state;
  pendingBot = null;
  if (!samePosition || !action || !botCanAct()) return;
  if (action.kind === 'skip') passBonus();
  else perform(action.id, action.to);
}

function useBotFallback() {
  botWorker?.terminate();
  botWorker = null;
  workerUnavailable = true;
  if (!pendingBot) return;
  const { id, position } = pendingBot;
  if (position !== state || !botCanAct()) { pendingBot = null; return; }
  const action = botAction(publicPosition(position), Math.random, { recentPositions, timeMs: 90 });
  receiveBotMove(id, action);
}

function requestBotMove() {
  if (!botCanAct() || pendingBot?.position === state) return;
  const id = ++botRequest;
  pendingBot = { id, position: state };
  if (workerUnavailable) { useBotFallback(); return; }
  try {
    if (!botWorker) {
      const worker = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' });
      botWorker = worker;
      worker.onmessage = ({ data }) => receiveBotMove(data.id, data.action);
      worker.onerror = event => {
        event.preventDefault();
        if (worker === botWorker) useBotFallback();
      };
    }
    botWorker.postMessage({ id, position: publicPosition(state), recentPositions });
  } catch {
    useBotFallback();
  }
}

function scheduleBot() {
  clearTimeout(botTimer);
  if (botCanAct()) botTimer = setTimeout(requestBotMove, reducedMotion.matches ? 100 : 300);
}

function perform(id, to) {
  if (locked) return;
  const update = act(state, id, to);
  if (!update) return;
  const currentGame = generation;
  const keyboardOnBoard = board.contains(document.activeElement);
  const { turnNumber, bonus } = state;
  state = update.state;
  rememberPosition();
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
    recordAction(event, turnNumber, Boolean(bonus));
    renderBoard();
    renderTurn();
    renderSummary();
    renderLog();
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
  else if (robot.team === state.turn) {
    const canMove = actionsFor(state, robot.id).length > 0;
    selected = canMove ? robot.id : null;
    renderBoard();
    renderTurn(canMove ? null : index);
    return;
  }
  renderBoard();
  renderTurn();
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
    renderTurn();
    return;
  }
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  if ((offset === -1 && index % SIZE === 0) || (offset === 1 && index % SIZE === SIZE - 1)) return;
  cells[index + offset]?.focus();
});

function passBonus() {
  if (locked || !state.bonus || state.result) return;
  const human = !botTurn();
  log.unshift({ team: state.turn, turn: state.turnNumber, title: `${TEAMS[state.turn].name} · бонус пропущен` });
  state = skipBonus(state);
  rememberPosition();
  selected = null;
  renderBoard();
  renderTurn();
  renderSummary();
  renderLog();
  renderResult();
  if (human && !state.result) cells[focusedIndex].focus({ preventScroll: true });
  scheduleBot();
}

skipButton.addEventListener('click', () => {
  if (!botTurn()) passBonus();
});

function openNew() {
  newForm.elements.mode.value = mode;
  newDialog.showModal();
}
for (const opener of document.querySelectorAll('[data-open-menu]')) {
  opener.addEventListener('click', () => {
    byId('mobile-mode-label').textContent = byId('mode-label').textContent;
    renderMenuSummary();
    menuDialog.showModal();
  });
}
byId('rules-button').addEventListener('click', () => {
  menuDialog.close();
  rulesDialog.showModal();
});
byId('new-button').addEventListener('click', () => {
  menuDialog.close();
  openNew();
});
for (const opener of document.querySelectorAll('[data-open-log]')) {
  opener.addEventListener('click', () => {
    if (menuDialog.open) menuDialog.close();
    renderHistory();
    logDialog.showModal();
    battleLog.scrollTop = 0;
  });
}
byId('cancel-new').addEventListener('click', () => newDialog.close());
for (const dialog of [rulesDialog, newDialog, menuDialog, logDialog]) {
  dialog.addEventListener('close', scheduleBot);
}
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
  pendingBot = null;
  botWorker?.terminate();
  botWorker = null;
  state = newGame(first);
  recentPositions.length = 0;
  rememberPosition();
  focusedIndex = first === 'blue' ? 5 : 40;
  locked = false;
  selected = null;
  log = [{ title: 'Партия началась' }];
  effects.replaceChildren();
  populateObjects();
  renderBoard();
  renderTurn();
  renderSummary();
  renderLog();
  renderResult();
}
start('blue');
