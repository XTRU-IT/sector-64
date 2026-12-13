import {
  act, actionsFor, canUseBonus, coordinate, other, positionKey, publicPosition, resumePosition,
  BASES, BONUSES, newGame, robotAt, SIZE, TEAMS,
} from './rules.js';
import { botAction } from './bot.js';
import { fieldForMatch, loadPreferences, playSound, storePreferences, updateSound } from './preferences.js';
import { MODULES, assembledRobot, moduleGraphic } from './robot-art.js';
import { colors, defaultRobot } from './robot-config.js';
import { api, createPortal, messageFor } from './online.js';

const ICONS = {
  brand: '<path d="m11 3 10 13.5L13 21l-10-4.5L11 3Zm0 0 2 18M3 16.5l8-2 10 2"/>',
  book: '<path d="M12 6a6 6 0 0 0-5-2H3v14h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4V4h-4a6 6 0 0 0-5 2Zm0 0v14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1.5 7.5M4 4v6h6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/>',
  attack: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  trophy: '<path d="M7 4h10v6a5 5 0 0 1-10 0V4Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v5m-4 0h8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  local: '<circle cx="8" cy="7" r="3"/><path d="M2 20v-2a6 6 0 0 1 12 0v2m2-16a3 3 0 0 1 0 6m1 3a5 5 0 0 1 5 5v2"/>',
  bot: '<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 3v4M2 12v3m20-3v3M8 13h.5m7 0h.5M9 17h6"/>',
  settings: '<path d="M5 4v16m7-16v16m7-16v16M3 9h4m3 6h4m3-8h4"/>',
  music: '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17" rx="3" ry="2"/><ellipse cx="17" cy="15" rx="3" ry="2"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01"/>',
  flag: '<path d="M5 21V4m0 1c3-4 9 3 14-1v10c-5 4-11-3-14 1"/>',
  artifact: '<path d="M12 3 4 17l8 4 8-4-8-14zm0 0v18"/>',
  logout: '<path d="M10 4H5v16h5m-1-8h11m-4-4 4 4-4 4"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  link: '<path d="m10 14 4-4m-6 7-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 6a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

const byId = id => document.getElementById(id);
const board = byId('board');
const objects = byId('objects');
const effects = byId('effects');
const boardStatus = byId('board-status');
const boardResult = byId('board-result');
const resultTitle = byId('result-title');
const resultReason = byId('result-reason');
const shotResult = byId('shot-result');
const boardPanel = boardStatus.closest('.board-panel');
const newDialog = byId('new-dialog');
const rulesDialog = byId('rules-dialog');
const botCard = byId('new-bot');
const botOptions = byId('bot-options');
const resumeBot = byId('continue-bot');
const restartBot = byId('restart-bot');
const settingsDialog = byId('settings-dialog');
const settingsForm = byId('settings-form');
const preview = byId('robot-preview');
const settings = loadPreferences();
const moduleSwatches = [];
let swatchPalette;
const bonusStrips = [byId('rival-bonuses'), byId('own-bonuses')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let state = newGame();
let mode;
let activeBonus = null;
let settingsTeam = 'red';
let onlineDraft;
let appearanceSaves = Promise.resolve();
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
let focusedIndex = 40;
let networkMatch;
let flipped = false;
let pollTimer;
let networkError = '';
let clockOffset = 0;
const guestSaveKey = 'sector64-bot-save-v1';
let menuRequest = 0;

const tokens = new Map();
const relics = new Map();
const baseAt = new Map(Object.entries(BASES).map(([team, cell]) => [cell, team]));
const baseStocks = {};
for (const team of Object.keys(BASES)) {
  const marker = document.createElement('div');
  marker.className = `base-marker ${team}`;
  marker.innerHTML = '<div class="base-pad"></div><div class="base-stock"><i></i><b>0</b></div>';
  baseStocks[team] = marker;
  byId('bases').append(marker);
}
const cells = Array.from({ length: SIZE ** 2 }, (_, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'cell';
  button.dataset.index = index;
  board.append(button);
  return button;
});

function viewIndex(index) {
  return flipped ? cells.length - 1 - index : index;
}

function place(node, index) {
  const visual = viewIndex(index);
  node.style.setProperty('--x', visual % SIZE);
  node.style.setProperty('--y', Math.floor(visual / SIZE));
}

function orientBoard() {
  flipped = networkMatch?.mode === 'pvp' && networkMatch.team === 'blue';
  board.replaceChildren(...(flipped ? [...cells].reverse() : cells));
  const columns = boardPanel.querySelectorAll('.col-labels span');
  const rows = boardPanel.querySelectorAll('.row-labels span');
  for (let i = 0; i < SIZE; i++) {
    columns[i].textContent = coordinate(viewIndex(i))[0];
    rows[i].textContent = coordinate(viewIndex(i * SIZE)).slice(1);
  }
  for (const [team, cell] of Object.entries(BASES)) {
    place(baseStocks[team], cell);
    baseStocks[team].classList.toggle('upper', viewIndex(cell) < SIZE);
  }
}

function playerTeam() {
  return networkMatch?.team ?? (mode === 'bot' ? 'red' : state.turn);
}

function appearance(team) {
  if (mode === 'bot' && team === 'blue') return defaultRobot(team);
  if (mode === 'pvp') {
    const saved = networkMatch.appearances?.[team];
    if (saved) return saved;
    if (team !== networkMatch.team) return defaultRobot(team);
  }
  return { color: settings.colors[team], ...settings.parts[team] };
}

function teamName(team) {
  if (mode !== 'pvp') return TEAMS[team].name;
  return team === networkMatch.team ? networkMatch.nick ?? 'Вы' : networkMatch.opponent ?? 'Соперник';
}

function settingsKit() {
  return mode === 'pvp' && onlineDraft ? onlineDraft : appearance(settingsTeam);
}

function renderAppearance(updatePieces = true) {
  if (updatePieces) {
    for (const robot of state.robots) {
      tokens.get(robot.id)?.querySelector('.piece').replaceChildren(assembledRobot(robot.team, appearance(robot.team)));
    }
  }
  renderPreview();
}

function renderPreview() {
  const team = settingsTeam;
  const kit = settingsKit();
  const { hex } = colors[kit.color];
  preview.className = `robot-preview ${team}`;
  preview.setAttribute('aria-label', `Внешний вид робота · ${teamName(team)}`);
  preview.replaceChildren(assembledRobot(team, kit));
  const key = `${team}/${hex}`;
  if (key !== swatchPalette) {
    for (const { slot, module } of moduleSwatches) slot.replaceChildren(moduleGraphic(team, module, hex));
    swatchPalette = key;
  }
}

function populateConstructor() {
  const palette = byId('robot-colors');
  for (const [value, { name, hex }] of Object.entries(colors)) {
    const swatch = document.createElement('label');
    swatch.className = 'color-choice';
    swatch.title = name;
    swatch.style.setProperty('--swatch', hex);
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'robotColor';
    input.value = value;
    input.setAttribute('aria-label', name);
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.setAttribute('aria-hidden', 'true');
    swatch.append(input, dot);
    palette.append(swatch);
  }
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
  const { color, ...parts } = settingsKit();
  controls.robotColor.value = color;
  byId('builder-title').textContent = `Конструктор · ${teamName(settingsTeam)}`;
  for (const [part, option] of Object.entries(parts)) controls.namedItem(part).value = option;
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
    piece.append(assembledRobot(robot.team, appearance(robot.team)));
    token.append(piece);
    place(token, robot.index);
    tokens.set(robot.id, token);
    objects.append(token);
  }
}

function botTurn() {
  return mode === 'bot' && state.turn === 'blue' && !state.result;
}

function playerCanAct() {
  return mode && !locked && !state.result && !botTurn() && (!networkMatch ||
    (networkMatch.status === 'active' && state.turn === networkMatch.team &&
      (!networkMatch.deadline || networkMatch.deadline > Date.now() + clockOffset)));
}

function populateBonusStrips() {
  for (const [index, strip] of bonusStrips.entries()) {
    for (const kind of Object.keys(BONUSES)) {
      const item = document.createElement(index ? 'button' : 'span');
      item.className = 'bonus-item';
      item.dataset.bonus = kind;
      item.innerHTML = `${icon(kind)}<b aria-hidden="true">0</b>`;
      if (index) {
        item.type = 'button';
        item.addEventListener('click', () => {
          activeBonus = activeBonus === kind ? null : kind;
          if (selected && !actionsFor(state, selected, activeBonus).length) selected = null;
          renderBoard();
          renderTurn();
        });
      } else {
        item.setAttribute('role', 'img');
      }
      strip.append(item);
    }
  }
}

function renderBonusStrips() {
  const own = playerTeam();
  for (const [index, team] of [other(own), own].entries()) {
    const strip = bonusStrips[index];
    strip.dataset.owner = team;
    strip.querySelector('.bonus-team').textContent = teamName(team);
    for (const item of strip.querySelectorAll('.bonus-item')) {
      const kind = item.dataset.bonus;
      const count = state.stock[team][kind];
      item.querySelector('b').textContent = count;
      item.setAttribute('aria-label', `${BONUSES[kind]}: ${count}`);
      item.toggleAttribute('data-empty', !count);
      if (index) {
        item.disabled = !playerCanAct() || !canUseBonus(state, kind);
        item.setAttribute('aria-pressed', activeBonus === kind);
      }
    }
  }
}

function renderBoard() {
  const inputAllowed = playerCanAct();
  const options = new Map(inputAllowed ? actionsFor(state, selected, activeBonus).map(action => [action.to, action.kind]) : []);
  const available = new Set(inputAllowed ? state.robots.filter(robot => actionsFor(state, robot.id, activeBonus).length).map(robot => robot.id) : []);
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
    if (baseTeam) labels.push(`база «${teamName(baseTeam)}» · трофеев ${state.trophies[baseTeam]}`);
    if (robot) labels.push(`${teamName(robot.team)}, робот ${robot.id.split('-')[1]}`);
    if (artifact) labels.push('артефакт');
    if (current) labels.push('выбран');
    if (action) labels.push(action === 'attack' ? 'атаковать' : 'переместиться');
    cell.setAttribute('aria-label', labels.join(', '));
    cell.tabIndex = index === focusedIndex && !state.result ? 0 : -1;
  }
  for (const [id, token] of tokens) token.classList.toggle('selected', id === selected);
}

function renderTurn() {
  const { turn, result } = state;
  boardPanel.dataset.team = result ? result.winner ?? 'neutral' : turn;
  const name = teamName(turn);
  let status = `Ход · ${name}`;
  let title = '';
  let reason = '';
  boardResult.hidden = !result;
  if (result?.winner) {
    const won = result.winner === playerTeam();
    title = mode === 'local' ? `Победа «${TEAMS[result.winner].name}»` : won ? 'Вы победили' : 'Вы проиграли';
    reason = {
      trophies: 'Все 8 трофеев собраны',
      elimination: 'Все роботы проигравшей стороны уничтожены',
      raid: 'База с трофеями захвачена',
      surrender: mode === 'local' ? 'Партия завершена сдачей' : won ? 'Соперник сдался' : 'Вы сдались',
    }[result.reason] ?? '';
    boardResult.dataset.outcome = mode === 'local' || won ? 'win' : 'loss';
    status = [title, reason].filter(Boolean).join(' · ');
  } else if (result) {
    title = status = 'Ничья';
    boardResult.dataset.outcome = 'draw';
  } else if (networkMatch?.status === 'cancelled') {
    status = 'Партия закрыта';
  } else if (networkMatch?.mode === 'pvp') {
    status = state.turn === networkMatch.team ? 'Ваш ход' : `Ход · ${name}`;
  }
  if (resultTitle.textContent !== title) resultTitle.textContent = title;
  if (resultReason.textContent !== reason) resultReason.textContent = reason;
  if (networkError) status = networkError;
  if (boardStatus.textContent !== status) boardStatus.textContent = status;
  const shot = !result && lastAction?.kind === 'attack' ? lastAction : null;
  const report = shot ? `${teamName(shot.team)} · ${shot.missed ? 'Промах' : 'Попадание'}` : '';
  if (shot) shotResult.dataset.owner = shot.team;
  if (shotResult.textContent !== report) shotResult.textContent = report;
  renderBonusStrips();
  renderClock();
}

function renderClock() {
  const clock = byId('match-clock');
  clock.hidden = !networkMatch?.deadline;
  if (clock.hidden) return;
  const seconds = Math.max(0, Math.ceil((networkMatch.deadline - Date.now() - clockOffset) / 1000));
  const text = `${seconds} с`;
  if (clock.textContent !== text) {
    clock.textContent = text;
    if (seconds === 0) {
      renderBoard();
      renderBonusStrips();
    }
  }
}

function animate(event) {
  const { id, kind, from, to, target, artifact, raided, team, missed } = event;
  const token = tokens.get(id);
  const isAttack = kind === 'attack';
  token.classList.add(isAttack ? 'charging' : 'moving');
  if (!missed) place(token, to);
  setTimeout(() => {
    token.classList.remove('moving', 'charging');
  }, reducedMotion.matches ? 0 : isAttack ? 270 : 230);
  const nodes = [];
  if (isAttack) {
    if (!missed) {
      const defeated = tokens.get(target.id);
      defeated.classList.add('captured');
      nodes.push(defeated);
      tokens.delete(target.id);
    }

    const beam = document.createElement('div');
    beam.className = `beam ${team}${missed ? ' miss' : ''}`;
    const direction = viewIndex(to) - viewIndex(from);
    const angle = direction === 1 ? 0 : direction === -1 ? 180 : direction > 0 ? 90 : -90;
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
  if ((isAttack && !missed) || artifact || raided) {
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
      points.textContent = `+${raided || 1}`;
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
  return !networkMatch && !locked && botTurn() && !document.querySelector('dialog[open]');
}

function receiveBotMove(id, action) {
  if (pendingBot?.id !== id) return;
  const samePosition = pendingBot.position === state;
  pendingBot = null;
  if (!samePosition || !action || !botCanAct()) return;
  perform(action.id, action.to, action.bonus);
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

function perform(id, to, bonus = null) {
  if (locked) return;
  if (networkMatch) return submitMove({ kind: 'act', id, to, bonus });
  const update = act(state, id, to, bonus);
  if (!update) return;
  const currentGame = generation;
  const keyboardOnBoard = board.contains(document.activeElement);
  const { event } = update;
  selected = null;
  activeBonus = null;
  focusedIndex = event.missed ? event.from : to;
  locked = true;
  renderBonusStrips();
  state = update.state;
  rememberPosition();
  saveGuest();
  renderBoard();
  animate(event);
  playSound(settings, event, state.result);
  if (keyboardOnBoard && !state.result) cells[focusedIndex].focus({ preventScroll: true });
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
  if (!playerCanAct()) return;
  const action = actionsFor(state, selected, activeBonus).find(option => option.to === index);
  if (action) {
    perform(selected, index, activeBonus);
    return;
  }
  const robot = robotAt(state, index);
  if (robot?.id === selected || !robot) selected = null;
  else if (robot.team === state.turn) {
    const canMove = actionsFor(state, robot.id, activeBonus).length > 0;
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
  const index = viewIndex(Number(event.target.dataset.index));
  if (event.key === 'Escape' && (selected || activeBonus) && !locked) {
    selected = null;
    activeBonus = null;
    renderBoard();
    renderTurn();
    return;
  }
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  if ((offset === -1 && index % SIZE === 0) || (offset === 1 && index % SIZE === SIZE - 1)) return;
  cells[viewIndex(index + offset)]?.focus();
});

function openNew() {
  if (newDialog.open) return;
  menuRequest++;
  setBotOptions(false);
  setBotBusy(false);
  showNewMessage('');
  newDialog.showModal();
}
newDialog.addEventListener('cancel', event => { if (!mode) event.preventDefault(); });
document.querySelector('[data-open-rules]').addEventListener('click', () => rulesDialog.showModal());
document.querySelector('[data-open-new]').addEventListener('click', openNew);
byId('menu-button').addEventListener('click', () => {
  settingsTeam = playerTeam();
  renderSettings();
  settingsDialog.showModal();
});

function saveOnlineAppearance(kit, seed = false) {
  const game = generation;
  const message = byId('robot-save-message');
  const retry = byId('robot-save-retry');
  if (!seed) {
    message.textContent = 'Сохраняем робота…';
    retry.hidden = true;
  }
  appearanceSaves = appearanceSaves.then(async () => {
    try {
      const { kit: saved } = await api('appearance', { kit, seed });
      if (game !== generation) return;
      if (onlineDraft === kit) {
        message.textContent = '';
      }
      if (networkMatch.status === 'finished') {
        syncMatch({
          ...networkMatch,
          appearances: { ...networkMatch.appearances, [networkMatch.team]: saved },
        });
      }
    } catch (error) {
      if (!seed && game === generation && onlineDraft === kit) {
        message.textContent = 'Не удалось сохранить робота.';
        retry.hidden = false;
      }
    }
  });
}
byId('robot-save-retry').onclick = () => {
  if (onlineDraft) saveOnlineAppearance(onlineDraft);
};

settingsForm.addEventListener('change', event => {
  const { name, value, checked } = event.target;
  const team = settingsTeam;
  if (event.target.disabled) return;
  if (name === 'field') {
    settings.field = value;
    if (value !== 'random') document.documentElement.dataset.field = value;
  } else if (name === 'music' || name === 'sounds') {
    settings[name] = checked;
    updateSound(settings);
    if (name === 'sounds' && checked) {
      setTimeout(() => playSound(settings, { kind: 'move' }), 100);
    }
  } else if (mode === 'pvp') {
    onlineDraft = { ...settingsKit(), [name === 'robotColor' ? 'color' : name]: name === 'robotColor' ? value : Number(value) };
    renderPreview();
    saveOnlineAppearance(onlineDraft);
    return;
  } else {
    if (name === 'robotColor') settings.colors[team] = value;
    else settings.parts[team][name] = Number(value);
    renderAppearance();
  }
  storePreferences(settings);
});
document.addEventListener('visibilitychange', () => updateSound(settings));
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', scheduleBot);
}
byId('new-local').addEventListener('click', () => {
  menuRequest++;
  updateSound(settings);
  start('local');
});
botCard.addEventListener('click', () => {
  if (!botOptions.hidden) setBotOptions(false);
  else chooseBot();
});
resumeBot.addEventListener('click', () => chooseBot('resume'));
restartBot.addEventListener('click', () => chooseBot('restart'));

function showNewMessage(message) {
  byId('new-message').textContent = message;
  byId('new-message').hidden = !message;
}

function readGuest() {
  try {
    const save = JSON.parse(localStorage.getItem(guestSaveKey));
    return save?.state && Array.isArray(save.recentPositions) ? save : null;
  } catch {
    return null;
  }
}

function saveGuest() {
  if (mode !== 'bot' || networkMatch) return;
  try {
    if (state.result) localStorage.removeItem(guestSaveKey);
    else localStorage.setItem(guestSaveKey, JSON.stringify({ state, recentPositions }));
  } catch { /* Local storage may be disabled. */ }
}

function setBotOptions(visible) {
  botOptions.hidden = !visible;
  botCard.setAttribute('aria-expanded', String(visible));
}

function setBotBusy(busy) {
  for (const button of [botCard, resumeBot, restartBot]) button.disabled = busy;
}

async function chooseBot(choice) {
  const ticket = ++menuRequest;
  const activeMenu = () => ticket === menuRequest && newDialog.open;
  const cloud = portal.onlineBot;
  const guest = cloud ? null : readGuest();
  showNewMessage('');
  updateSound(settings);
  if (cloud) setBotBusy(true);
  let focusResume = false;
  let focusCard = false;
  try {
    // Let the player decide explicitly before replacing a saved position.
    let match = cloud && choice !== 'restart' ? (await api('bot')).match : null;
    if (!activeMenu()) return;
    const saved = cloud ? match?.status === 'active' : Boolean(guest);
    if (!choice && saved) {
      setBotOptions(true);
      focusResume = true;
      return;
    }
    if (choice === 'resume' && !saved) {
      setBotOptions(false);
      showNewMessage('Сохранённая партия уже завершилась.');
      focusCard = true;
      return;
    }
    if (cloud) {
      if (choice !== 'resume') ({ match } = await api('bot', { replace: choice === 'restart' }));
      if (activeMenu()) startMatch(match);
      return;
    }
    start('bot', choice === 'resume' ? guest.state : undefined);
    if (choice === 'resume') recentPositions.splice(0, recentPositions.length, ...guest.recentPositions);
    saveGuest();
    scheduleBot();
  } catch (error) {
    if (activeMenu()) showNewMessage(messageFor(error));
  } finally {
    if (activeMenu()) {
      setBotBusy(false);
      if (focusResume) resumeBot.focus();
      if (focusCard) botCard.focus();
    }
  }
}

function setMatchUrl(match) {
  const url = new URL(location.href);
  url.searchParams.delete('login');
  url.searchParams.delete('invite');
  if (match) url.searchParams.set('match', match.id);
  else url.searchParams.delete('match');
  history.replaceState(null, '', url);
}

function start(picked, position = newGame(), match = null) {
  generation++;
  clearTimeout(botTimer);
  clearTimeout(pollTimer);
  pendingBot = null;
  botWorker?.terminate();
  botWorker = null;
  mode = picked;
  networkMatch = match;
  onlineDraft = null;
  byId('robot-save-message').textContent = '';
  byId('robot-save-retry').hidden = true;
  networkError = '';
  state = resumePosition(position);
  orientBoard();
  setMatchUrl(match);
  byId('close-new').hidden = false;
  newDialog.close();
  boardPanel.dataset.mode = mode;
  document.documentElement.dataset.field = fieldForMatch(settings.field);
  recentPositions.length = 0;
  rememberPosition();
  renderAppearance(false);
  focusedIndex = viewIndex(40);
  locked = false;
  activeBonus = null;
  selected = null;
  lastAction = null;
  effects.replaceChildren();
  populateObjects();
  renderBoard();
  renderTurn();
  renderBases();
}

function syncMatch(match) {
  if (match.id !== networkMatch?.id || match.version < networkMatch.version) return;
  clockOffset = match.serverTime - Date.now();
  const moved = match.version !== networkMatch.version;
  const looksChanged = JSON.stringify(match.appearances) !== JSON.stringify(networkMatch.appearances);
  if (onlineDraft && !byId('robot-save-message').textContent &&
      JSON.stringify(onlineDraft) === JSON.stringify(match.appearances?.[match.team])) onlineDraft = null;
  if (!moved && !looksChanged) return;
  const animateAction = moved && match.version === networkMatch.version + 1 && match.event && tokens.has(match.event.id);
  networkMatch = match;
  networkError = '';
  if (!moved) {
    renderAppearance();
    if (settingsDialog.open && !onlineDraft) renderSettings();
    renderTurn();
    return;
  }
  state = match.state;
  activeBonus = selected = null;
  lastAction = match.event;
  if (animateAction) {
    animate(match.event);
    if (looksChanged) renderAppearance();
    playSound(settings, match.event, state.result);
  } else {
    effects.replaceChildren();
    populateObjects();
  }
  renderBoard();
  renderTurn();
  renderBases();
  if (looksChanged && settingsDialog.open && !onlineDraft) renderSettings();
}

function pollMatch() {
  clearTimeout(pollTimer);
  if (networkMatch?.status !== 'active') return;
  const currentGame = generation;
  const id = networkMatch.id;
  pollTimer = setTimeout(async () => {
    try {
      const { match } = await api('matches/' + id);
      if (currentGame !== generation) return;
      syncMatch(match);
      if (networkError) {
        networkError = '';
        renderTurn();
      }
    } catch (error) {
      if (currentGame !== generation) return;
      networkError = messageFor(error);
      renderTurn();
    }
    pollMatch();
  }, mode === 'bot' && botTurn() ? 350 : 850);
}

function startMatch(match) {
  clockOffset = match.serverTime - Date.now();
  start(match.mode, match.state, match);
  if (match.mode === 'pvp' && match.status === 'active' && !match.appearances?.[match.team]) {
    saveOnlineAppearance(appearance(match.team), true);
  }
  pollMatch();
}

async function submitMove(input) {
  if (!networkMatch || locked) return;
  const currentGame = generation;
  locked = true;
  renderBoard();
  renderTurn();
  try {
    const { match } = await api('matches/' + networkMatch.id, { ...input, version: networkMatch.version });
    if (currentGame === generation) syncMatch(match);
  } catch (error) {
    if (currentGame !== generation) return;
    if (error.data?.match) syncMatch(error.data.match);
    networkError = messageFor(error);
  } finally {
    if (currentGame === generation) {
      locked = false;
      renderBoard();
      renderTurn();
      pollMatch();
    }
  }
}

const portal = createPortal({
  startMatch, currentMatch: () => networkMatch, submitMove,
  returnToGameMenu(reset = false) {
    if (reset) {
      start('local');
      renderBoard();
      return;
    }
    if (!mode && !document.querySelector('dialog[open]')) openNew();
  },
});
byId('match-clock').onclick = () => portal.openLobby();
setInterval(renderClock, 250);
populateConstructor();
populateBonusStrips();
orientBoard();
renderAppearance();
populateObjects();
renderBoard();
renderTurn();
openNew();
portal.init();
