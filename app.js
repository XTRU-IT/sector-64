import {
  act, actionsFor, allActions, coordinate, positionKey, publicPosition,
  BASES, newGame, robotAt, SIZE, skipBonus, TEAMS, trophyValue,
} from './rules.js';
import { botAction } from './bot.js';
import { fieldForMatch, loadPreferences, palette, playSound, robotGraphic, storePreferences, updateSound } from './preferences.js';
import { MODULES, moduleGraphic } from './robot-art.js';

const ICONS = {
  brand: '<path d="M12 2.5 21 7v10l-9 4.5L3 17V7l9-4.5Z"/><path d="m3 7 9 5 9-5M12 12v9.5M7.5 4.8l9 5v4.7"/>',
  book: '<path d="M12 6a6 6 0 0 0-5-2H3v14h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4V4h-4a6 6 0 0 0-5 2Zm0 0v14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="#191925"/><circle cx="15" cy="12" r="2" fill="#191925"/><circle cx="9" cy="18" r="2" fill="#191925"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1.5 7.5M4 4v6h6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

const byId = id => document.getElementById(id);
const board = byId('board');
const objects = byId('objects');
const effects = byId('effects');
const menuDialog = byId('menu-dialog');
const boardStatus = byId('board-status');
const boardPanel = boardStatus.closest('.board-panel');
const newDialog = byId('new-dialog');
const rulesDialog = byId('rules-dialog');
const newForm = byId('new-form');
const settingsDialog = byId('settings-dialog');
const settingsForm = byId('settings-form');
const preview = byId('robot-preview');
const settings = loadPreferences();
const moduleSwatches = [];
let swatchPalette;
const skipButton = document.querySelector('[data-skip-bonus]');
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
let lastAction = null;
let focusedIndex = 5;

const tokens = new Map();
const relics = new Map();
const baseAt = new Map(Object.entries(BASES).map(([team, cell]) => [cell, team]));
const baseStocks = {};
for (const [team, cell] of Object.entries(BASES)) {
  const marker = document.createElement('div');
  marker.className = `base-marker ${team}`;
  marker.innerHTML = '<div class="base-pad"></div><div class="base-stock"><i></i><b>0</b></div>';
  place(marker, cell);
  baseStocks[team] = marker;
  byId('bases').append(marker);
}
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

function renderAppearance() {
  const root = document.documentElement;
  for (const team of Object.keys(TEAMS)) {
    const { hex } = palette(settings, team);
    const rgb = hex.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16)).join(' ');
    root.style.setProperty(`--${team}`, hex);
    root.style.setProperty(`--${team}-rgb`, rgb);
  }
  for (const robot of state.robots) {
    tokens.get(robot.id)?.querySelector('.piece').replaceChildren(robotGraphic(settings, robot.team));
  }
  renderPreview();
}

function renderPreview() {
  const team = settingsForm.elements.kitTeam.value;
  const { hue } = palette(settings, team);
  preview.className = `robot-preview ${team}`;
  preview.setAttribute('aria-label', `Внешний вид робота отряда «${TEAMS[team].name}»`);
  preview.replaceChildren(robotGraphic(settings, team));
  const key = `${team}/${hue}`;
  if (key !== swatchPalette) {
    for (const { slot, module } of moduleSwatches) slot.replaceChildren(moduleGraphic(team, module, hue));
    swatchPalette = key;
  }
}

function populateConstructor() {
  const slots = byId('builder-parts');
  for (const [part, title] of Object.entries({ head: 'Голова', body: 'Торс', legs: 'Шасси' })) {
    const group = document.createElement('fieldset');
    group.className = 'module-group';
    const legend = document.createElement('legend');
    legend.textContent = title;
    group.append(legend);
    const options = document.createElement('div');
    options.className = 'module-options';
    for (const module of MODULES[part]) {
      const card = document.createElement('label');
      card.className = 'module-card';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = part;
      input.value = module.id;
      const slot = document.createElement('span');
      slot.className = 'module-art';
      const name = document.createElement('span');
      name.textContent = module.name;
      card.append(input, slot, name);
      options.append(card);
      moduleSwatches.push({ slot, module });
    }
    group.append(options);
    slots.append(group);
  }
}

function renderSettings() {
  const controls = settingsForm.elements;
  controls.music.checked = settings.music;
  controls.sounds.checked = settings.sounds;
  controls.field.value = settings.field;
  controls.blueColor.value = settings.colors.blue;
  controls.redColor.value = settings.colors.red;
  const kit = settings.parts[controls.kitTeam.value];
  for (const [part, option] of Object.entries(kit)) controls.namedItem(part).value = option;
  renderPreview();
}

function renderBases() {
  for (const [team, marker] of Object.entries(baseStocks)) {
    const amount = String(state.trophies[team]);
    const tally = marker.querySelector('b');
    if (tally.textContent !== amount) {
      tally.textContent = amount;
      if (!reducedMotion.matches) marker.querySelector('.base-stock').animate(
        [{ scale: 1.18 }, { scale: 1 }], { duration: 230, easing: 'ease-out' },
      );
    }
    marker.classList.toggle('occupied', Boolean(robotAt(state, BASES[team])));
  }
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
    const piece = document.createElement('div');
    piece.className = 'piece';
    piece.append(robotGraphic(settings, robot.team));
    token.append(piece);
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
    cell.classList.toggle('last-from', index === lastAction?.from);
    cell.classList.toggle('last-to', index === lastAction?.to);
    const labels = [coordinate(index)];
    const baseTeam = baseAt.get(index);
    if (baseTeam) labels.push(`база «${TEAMS[baseTeam].name}» · трофеев ${state.trophies[baseTeam]}`);
    if (robot) labels.push(`${TEAMS[robot.team].name}, робот ${robot.id.split('-')[1]}`);
    if (artifact) labels.push('артефакт');
    if (current) labels.push('выбран');
    if (action) labels.push(action === 'attack' ? 'атаковать' : 'переместиться');
    cell.setAttribute('aria-label', labels.join(', '));
    cell.tabIndex = index === focusedIndex && !state.result ? 0 : -1;
  }
  for (const [id, token] of tokens) token.classList.toggle('selected', id === selected);
}

function renderTurn() {
  const { turn, result, bonus } = state;
  boardPanel.dataset.team = result ? result.winner ?? 'neutral' : turn;
  const name = TEAMS[turn].name;
  let status = `Ход · ${name}`;
  if (result?.winner) {
    const reason = result.reason === 'raid' ? 'база захвачена' : 'отряд соперника уничтожен';
    status = `Победа «${TEAMS[result.winner].name}» · ${reason}`;
  } else if (result) {
    status = 'Ничья';
  } else if (bonus && !botTurn()) {
    status = `${name} · ${bonus.kind === 'move' ? 'бонусный шаг' : 'бонусный выстрел'}`;
  }
  if (boardStatus.textContent !== status) boardStatus.textContent = status;
  skipButton.hidden = !bonus || botTurn() || Boolean(result);
  skipButton.disabled = locked;
}

function animate(event) {
  const { id, kind, from, to, target, artifact, raided, team } = event;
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
  if (isAttack || artifact || raided) {
    const burst = document.createElement('div');
    burst.className = `burst${isAttack && !raided ? ' hit' : ''}`;
    burst.innerHTML = '<i></i>';
    for (let i = 0; i < 6; i++) {
      const spark = document.createElement('em');
      spark.style.setProperty('--angle', `${i * 60 + 15}deg`);
      burst.append(spark);
    }
    if (artifact || raided) {
      const points = document.createElement('b');
      points.textContent = `+${raided || trophyValue(artifact)}`;
      burst.append(points);
    }
    place(burst, to);
    effects.append(burst);
    nodes.push(burst);
  }
  setTimeout(() => nodes.forEach(node => node.remove()), reducedMotion.matches ? 0 : 765);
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
  state = update.state;
  rememberPosition();
  const { event } = update;
  selected = state.bonus?.id ?? null;
  focusedIndex = to;
  locked = true;
  renderBoard();
  animate(event);
  skipButton.disabled = true;
  playSound(settings, event, state.result);
  if (keyboardOnBoard && !state.result) cells[to].focus({ preventScroll: true });
  setTimeout(() => {
    if (currentGame !== generation) return;
    locked = false;
    lastAction = event;
    renderBoard();
    renderTurn();
    renderBases();
    if (state.result && !document.querySelector('dialog[open]')) boardStatus.focus({ preventScroll: true });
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
    renderTurn();
    return;
  }
  renderBoard();
  renderTurn();
}

board.addEventListener('click', event => {
  const cell = event.target.closest('.cell');
  if (cell) {
    updateSound(settings);
    clickCell(Number(cell.dataset.index));
  }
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
  state = skipBonus(state);
  rememberPosition();
  selected = null;
  renderBoard();
  renderTurn();
  renderBases();
  if (human && !state.result) cells[focusedIndex].focus({ preventScroll: true });
  scheduleBot();
}

skipButton.addEventListener('click', () => {
  if (botTurn()) return;
  menuDialog.close();
  passBonus();
});

function openNew() {
  newForm.elements.mode.value = mode;
  newDialog.showModal();
}
byId('menu-button').addEventListener('click', () => menuDialog.showModal());
for (const opener of document.querySelectorAll('[data-open-rules]')) {
  opener.addEventListener('click', () => {
    if (menuDialog.open) menuDialog.close();
    rulesDialog.showModal();
  });
}
for (const opener of document.querySelectorAll('[data-open-new]')) {
  opener.addEventListener('click', () => {
    if (menuDialog.open) menuDialog.close();
    openNew();
  });
}
byId('settings-button').addEventListener('click', () => {
  renderSettings();
  menuDialog.close();
  settingsDialog.showModal();
});
settingsForm.addEventListener('change', event => {
  const { name, value, checked } = event.target;
  const team = settingsForm.elements.kitTeam.value;
  if (name === 'kitTeam') { renderSettings(); return; }
  if (name === 'field') {
    settings.field = value;
    if (value !== 'random') document.documentElement.dataset.field = value;
  } else if (name === 'music' || name === 'sounds') {
    settings[name] = checked;
    updateSound(settings);
    if (name === 'sounds' && checked) {
      setTimeout(() => playSound(settings, { kind: 'move' }), 100);
    }
  } else {
    if (name === 'blueColor') settings.colors.blue = value;
    else if (name === 'redColor') settings.colors.red = value;
    else settings.parts[team][name] = Number(value);
    renderAppearance();
  }
  storePreferences(settings);
});
document.addEventListener('visibilitychange', () => updateSound(settings));
byId('cancel-new').addEventListener('click', () => newDialog.close());
for (const dialog of [rulesDialog, newDialog, menuDialog, settingsDialog]) {
  dialog.addEventListener('close', scheduleBot);
}
newForm.addEventListener('submit', event => {
  event.preventDefault();
  mode = newForm.elements.mode.value;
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
  document.documentElement.dataset.field = fieldForMatch(settings.field);
  recentPositions.length = 0;
  rememberPosition();
  focusedIndex = first === 'blue' ? 5 : 40;
  locked = false;
  selected = null;
  lastAction = null;
  effects.replaceChildren();
  populateObjects();
  renderBoard();
  renderTurn();
  renderBases();
}
populateConstructor();
renderSettings();
renderAppearance();
start('blue');
