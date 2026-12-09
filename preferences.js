const STORAGE_KEY = 'sector64.preferences';
export const palettes = {
  blue: { cobalt: { hex: '#70dcff', hue: 0 }, jade: { hex: '#78efac', hue: -42 }, violet: { hex: '#c4a4ff', hue: 60 } },
  red: { magma: { hex: '#ff887a', hue: 0 }, amber: { hex: '#ffd16e', hue: 32 }, rose: { hex: '#ff94cf', hue: -45 } },
};
const standardColors = { blue: 'cobalt', red: 'magma' };
const fields = ['sector', 'slate', 'sand'];
const parts = ['head', 'body', 'legs'];
const standardParts = () => ({ head: 0, body: 0, legs: 0 });

export function loadPreferences() {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
  const settings = {
    music: stored?.music === true,
    sounds: stored?.sounds === true,
    field: fields.includes(stored?.field) ? stored.field : 'sector',
    colors: {},
    parts: {},
  };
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

export function storePreferences(settings) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch {}
}

export function palette(settings, team) {
  return palettes[team][settings.colors[team]];
}

export function robotGraphic(settings, team) {
  const kit = settings.parts[team];
  const { hex, hue } = palette(settings, team);
  if (!kit.head && !kit.body && !kit.legs) {
    const image = document.createElement('img');
    image.src = `./assets/${team}.webp`;
    image.alt = '';
    image.draggable = false;
    image.style.setProperty('--sprite-hue', `${hue}deg`);
    return image;
  }

  const graphic = document.createElement('canvas');
  graphic.width = graphic.height = 36;
  graphic.setAttribute('aria-hidden', 'true');
  const paint = graphic.getContext('2d');
  if (!paint) return graphic;
  const dark = '#111622', shade = '#37445c', plates = '#8291a7', light = '#c9d8e6';
  function rect(color, x, y, w, h) {
    paint.fillStyle = color;
    paint.fillRect(x, y, w, h);
  }
  function poly(color, points) {
    paint.fillStyle = color;
    paint.beginPath();
    for (const [x, y] of points) paint.lineTo(x, y);
    paint.closePath();
    paint.fill();
  }
  if (kit.legs === 1) {
    rect(dark, 5, 23, 26, 11);
    rect(shade, 5, 25, 26, 6);
    rect(plates, 7, 26, 22, 3);
    for (let x = 8; x < 29; x += 5) rect(dark, x, 28, 2, 4);
    rect(hex, 5, 24, 26, 1);
  } else if (kit.legs === 2) {
    poly(dark, [[7,23],[29,23],[34,28],[29,32],[7,32],[2,28]]);
    rect(shade, 7, 26, 22, 4);
    rect(hex, 6, 30, 7, 2);
    rect(hex, 23, 30, 7, 2);
    rect(light, 9, 33, 2, 2);
    rect(light, 25, 33, 2, 2);
  } else {
    for (const x of [9, 21]) {
      rect(dark, x - 1, 22, 8, 12);
      rect(plates, x, 23, 5, 7);
      rect(shade, x - 2, 30, 9, 3);
      rect(hex, x, 29, 5, 1);
    }
  }

  const widths = [10, 13, 9];
  const width = widths[kit.body];
  poly(dark, [[18-width,15],[22+width,15],[22+width,24],[25,28],[10,28],[8-width/3,23]]);
  poly(shade, [[19-width,16],[19+width,16],[24,27],[11,27]]);
  poly(plates, [[19-width,16],[19+width,16],[24,21],[12,21]]);
  rect(hex, 15, 20, 6, 4);
  rect(light, 17, 20, 2, 1);
  rect(dark, 4, 17, 5, 9);
  rect(shade, 5, 17, 4, 5);
  rect(hex, 5, 21, 3, 1);
  rect(dark, 28, 17, 5, 9);
  rect(plates, 29, 17, 3, 5);
  rect(hex, 29, 21, 3, 1);

  if (kit.head === 1) {
    poly(dark, [[10,8],[14,5],[24,5],[28,8],[28,15],[10,15]]);
    rect(plates, 14, 6, 10, 3);
    rect(shade, 11, 12, 16, 3);
    rect(hex, 12, 10, 14, 2);
    rect(light, 15, 10, 6, 1);
  } else if (kit.head === 2) {
    rect(dark, 12, 5, 13, 11);
    rect(plates, 13, 5, 11, 4);
    rect(shade, 13, 9, 10, 6);
    rect(hex, 15, 10, 7, 2);
    rect(light, 24, 2, 1, 5);
    rect(hex, 23, 1, 3, 2);
  } else {
    rect(dark, 11, 7, 15, 9);
    rect(plates, 12, 7, 13, 4);
    rect(shade, 13, 11, 11, 4);
    rect(hex, 14, 11, 9, 2);
    rect(light, 16, 11, 5, 1);
  }
  return graphic;
}

let audioContext;
let musicBus;
let musicTimer;
let musicStep = 0;
const melody = [55, null, 62, 67, 55, null, 65, 62, 53, null, 60, 65, 58, null, 62, 65];

function note(output, pitch, length, volume, type = 'sine', delay = 0) {
  const start = audioContext.currentTime + delay;
  const oscillator = audioContext.createOscillator();
  oscillator.type = type;
  oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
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
        const pitch = melody[musicStep % melody.length];
        if (musicStep % 4 === 0) note(musicBus, melody[musicStep % melody.length] - 12, 1.65, .042);
        if (pitch !== null) note(musicBus, pitch, .72, .052, 'triangle');
        musicStep++;
      }, 470);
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
  if (result?.winner) {
    [60, 64, 67, 72].forEach((pitch, i) => note(output, pitch, .26, .07, 'triangle', i * .105));
  } else if (event.artifact) {
    [69, 76].forEach((pitch, i) => note(output, pitch, .2, .08, 'sine', i * .07));
  } else if (event.kind === 'attack') {
    note(output, 41, .18, .09, 'sawtooth');
    note(output, 35, .15, .055, 'triangle', .025);
  } else {
    note(output, 48, .09, .055, 'triangle');
  }
}
