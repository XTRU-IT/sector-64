import { colors, defaultRobot, robotParts } from './robot-config.js';

const STORAGE_KEY = 'sector64.preferences';
const previousColors = { cobalt: 'cyan', jade: 'green', magma: 'red', amber: 'yellow', rose: 'red' };
const fields = ['blue-desert', 'red-sand', 'yellow-desert', 'concrete'];
const previousFields = { sector: 'concrete', slate: 'concrete', sand: 'yellow-desert' };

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
  for (const team of ['red', 'blue']) {
    const { color: defaultColor, ...kit } = defaultRobot(team);
    const color = stored?.colors?.[team];
    settings.colors[team] = Object.hasOwn(colors, color) ? color
      : Object.hasOwn(previousColors, color) ? previousColors[color] : defaultColor;
    for (const part of robotParts) {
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

const stepSound = { url: './assets/audio/step.mp3', gain: .75 };
const shotSounds = [
  { url: './assets/audio/shot-1.mp3', gain: .44 },
  { url: './assets/audio/shot-2.mp3', gain: .58 },
  { url: './assets/audio/shot-3.mp3', gain: .32 },
];
const musicFile = './assets/audio/music.mp3';
const effectBuffers = new Map();
const playingEffects = new Map();
let audioContext;
let effectsBus;
let music;

function loadEffect(url) {
  if (!effectBuffers.has(url)) {
    const request = fetch(url)
      .then(response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return response.arrayBuffer();
      })
      .then(bytes => audioContext.decodeAudioData(bytes))
      .catch(() => {
        effectBuffers.delete(url);
        return null;
      });
    effectBuffers.set(url, request);
  }
  return effectBuffers.get(url);
}

function note(pitch, length, volume, type, delay) {
  const start = audioContext.currentTime + delay;
  const oscillator = audioContext.createOscillator();
  oscillator.type = type;
  oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
  const envelope = audioContext.createGain();
  envelope.gain.setValueAtTime(.0001, start);
  envelope.gain.exponentialRampToValueAtTime(volume, start + .025);
  envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
  oscillator.connect(envelope).connect(effectsBus);
  oscillator.start(start);
  oscillator.stop(start + length + .01);
}

export function updateSound(settings) {
  const audible = !document.hidden;
  if (music && (!audible || !settings.music)) music.pause();
  if (effectsBus) effectsBus.gain.value = audible && settings.sounds ? 1 : 0;
  if (!audible || (!settings.music && !settings.sounds)) return;

  const Audio = window.AudioContext ?? window.webkitAudioContext;
  if (!Audio) return;
  if (!audioContext) {
    try { audioContext = new Audio(); } catch { return; }
    effectsBus = audioContext.createGain();
    effectsBus.gain.value = settings.sounds ? 1 : 0;
    effectsBus.connect(audioContext.destination);
  }
  if (audioContext.state !== 'running') audioContext.resume().catch(() => {});

  if (settings.sounds) {
    loadEffect(stepSound.url);
    for (const shot of shotSounds) loadEffect(shot.url);
  }
  if (!settings.music) return;
  if (!music) {
    music = new window.Audio(musicFile);
    music.loop = true;
    const volume = audioContext.createGain();
    volume.gain.value = .23;
    audioContext.createMediaElementSource(music).connect(volume).connect(audioContext.destination);
  }
  if (music.paused) music.play().catch(() => {});
}

export function playSound(settings, event, result) {
  if (!settings.sounds || !audioContext || document.hidden) return;
  const { kind } = event;
  const sound = kind === 'attack' ? shotSounds[Math.floor(Math.random() * shotSounds.length)] : stepSound;
  loadEffect(sound.url).then(buffer => {
    if (!buffer || !settings.sounds || document.hidden || audioContext.state !== 'running') return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    const volume = audioContext.createGain();
    volume.gain.value = sound.gain;
    source.connect(volume).connect(effectsBus);
    const previous = playingEffects.get(kind);
    if (previous) previous.stop();
    playingEffects.set(kind, source);
    source.onended = () => {
      if (playingEffects.get(kind) === source) playingEffects.delete(kind);
      source.disconnect();
      volume.disconnect();
    };
    source.start();
  });
  if (audioContext.state !== 'running') return;
  if (result?.winner) {
    [60, 64, 67, 72].forEach((pitch, i) => note(pitch, .26, .055, 'triangle', .3 + i * .105));
  } else if (event.artifact) {
    [69, 76].forEach((pitch, i) => note(pitch, .2, .055, 'sine', .17 + i * .07));
  }
}
