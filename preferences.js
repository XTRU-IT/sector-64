import { assembledRobot } from './robot-art.js';

const STORAGE_KEY = 'sector64.preferences';
export const palettes = {
  blue: { cobalt: { hex: '#70dcff', hue: 0 }, jade: { hex: '#78efac', hue: -42 }, violet: { hex: '#c4a4ff', hue: 60 } },
  red: { magma: { hex: '#ff887a', hue: 0 }, amber: { hex: '#ffd16e', hue: 32 }, rose: { hex: '#ff94cf', hue: -45 } },
};
const standardColors = { blue: 'cobalt', red: 'magma' };
const fields = ['blue-desert', 'red-sand', 'yellow-desert', 'concrete'];
const previousFields = { sector: 'concrete', slate: 'concrete', sand: 'yellow-desert' };
const parts = ['head', 'body', 'legs'];
const standardParts = () => ({ head: 0, body: 0, legs: 0 });
export const defaultBotAppearance = { colors: standardColors, parts: { blue: standardParts() } };

export function loadPreferences() {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
  const field = stored?.field;
  const settings = {
    music: stored?.music !== false,
    sounds: stored?.sounds !== false,
    field: 'concrete',
    colors: {},
    parts: {},
  };
  if (field === 'random' || fields.includes(field)) settings.field = field;
  else if (Object.hasOwn(previousFields, field)) settings.field = previousFields[field];
  for (const team of Object.keys(palettes)) {
    const color = stored?.colors?.[team];
    settings.colors[team] = Object.hasOwn(palettes[team], color) ? color : standardColors[team];
    const kit = standardParts();
    for (const part of parts) {
      const option = stored?.parts?.[team]?.[part];
      if ([0, 1, 2].includes(option)) kit[part] = option;
    }
    settings.parts[team] = kit;
  }
  return settings;
}

export function fieldForMatch(field) {
  return field === 'random' ? fields[Math.floor(Math.random() * fields.length)] : field;
}

export function storePreferences(settings) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch {}
}

export function palette(settings, team) {
  return palettes[team][settings.colors[team]];
}

export function robotGraphic(settings, team) {
  return assembledRobot(team, settings.parts[team], palette(settings, team).hue);
}

let audioContext;
let musicBus;
let musicTimer;
let musicStep = 0;
const progression = [[43, 58, 62], [39, 55, 62], [46, 60, 65], [41, 58, 63]];
const pulse = [1, null, 2, null, 1, 2, null, 2];

function note(output, pitch, length, volume, type = 'sine', delay = 0, endPitch = pitch) {
  const start = audioContext.currentTime + delay;
  const oscillator = audioContext.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(440 * 2 ** ((pitch - 69) / 12), start);
  oscillator.frequency.exponentialRampToValueAtTime(440 * 2 ** ((endPitch - 69) / 12), start + length);
  const envelope = audioContext.createGain();
  envelope.gain.setValueAtTime(.0001, start);
  envelope.gain.exponentialRampToValueAtTime(volume, start + .025);
  envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
  oscillator.connect(envelope).connect(output);
  oscillator.start(start);
  oscillator.stop(start + length + .01);
}

export function updateSound(settings) {
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  if (!Audio) return;
  if ((settings.music || settings.sounds) && !document.hidden) {
    if (!audioContext) {
      try { audioContext = new Audio(); } catch { return; }
      musicBus = audioContext.createGain();
      musicBus.connect(audioContext.destination);
    }
    audioContext.resume().catch(() => {});
  }
  if (!audioContext) return;

  if (settings.music && !document.hidden) {
    musicBus.gain.value = 1;
    if (musicTimer === undefined) {
      musicTimer = setInterval(() => {
        if (audioContext.state !== 'running') return;
        const beat = musicStep % pulse.length;
        const chord = progression[Math.floor(musicStep / pulse.length) % progression.length];
        if (beat === 0 || beat === 4) note(musicBus, chord[0], 1.35, .038);
        if (beat === 0) {
          note(musicBus, chord[1], 2.5, .017, 'sine', .02);
          note(musicBus, chord[2], 2.9, .014, 'sine', .07);
        }
        if (pulse[beat] !== null) note(musicBus, chord[pulse[beat]] + 12, .43, .021, 'triangle');
        musicStep++;
      }, 355);
    }
  } else {
    clearInterval(musicTimer);
    musicTimer = undefined;
    musicBus.gain.value = 0;
  }
}

export function playSound(settings, event, result) {
  if (!settings.sounds || audioContext?.state !== 'running' || document.hidden) return;
  const output = audioContext.destination;
  if (event.kind === 'attack') {
    note(output, 88, .18, .048, 'sawtooth', 0, 40);
    note(output, 76, .27, .034, 'triangle', .02, 46);
    if (!event.missed) note(output, 40, .15, .08, 'sine', .11, 27);
  } else {
    note(output, 49, .095, .052, 'triangle', 0, 36);
    note(output, 78, .055, .029, 'sine', .035, 61);
  }
  if (result?.winner) {
    [60, 64, 67, 72].forEach((pitch, i) => note(output, pitch, .26, .055, 'triangle', .3 + i * .105));
  } else if (event.artifact) {
    [69, 76].forEach((pitch, i) => note(output, pitch, .2, .055, 'sine', .17 + i * .07));
  }
}
