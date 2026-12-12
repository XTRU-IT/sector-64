export const MODULES = {
  head: [
    { id: 0, name: 'Шпиль', rect: [3, 3, 183, 322], joint: [92, 312], scale: .26 },
    { id: 2, name: 'Окулус', rect: [191, 3, 171, 308], joint: [85, 298], scale: .27 },
    { id: 1, name: 'Горизонт', rect: [367, 3, 349, 240], joint: [175, 230], scale: .285 },
  ],
  body: [
    { id: 0, name: 'Ядро', rect: [3, 330, 378, 347], joint: [192, 14], reach: 245 },
    { id: 1, name: 'Бастион', rect: [386, 330, 379, 353], joint: [187, 16], reach: 250 },
    { id: 2, name: 'Вектор', rect: [770, 330, 371, 348], joint: [188, 14], reach: 254 },
  ],
  legs: [
    { id: 2, name: 'Арахна', rect: [3, 688, 413, 361], joint: [200, 12], spread: 1.36 },
    { id: 1, name: 'Гирон', rect: [421, 688, 253, 374], joint: [127, 14] },
    { id: 0, name: 'Страйдер', rect: [679, 688, 350, 367], joint: [175, 14] },
  ],
};

const atlases = Object.fromEntries(['blue', 'red'].map(team => {
  const sprite = new Image();
  sprite.src = `./assets/modules-${team}.webp`;
  return [team, sprite.decode().then(() => sprite, () => null)];
}));

function artCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

function drawPart(ctx, atlas, module, x, y, sx, sy = sx) {
  const [left, top, width, height] = module.rect;
  ctx.drawImage(atlas, left, top, width, height, x, y, width * sx, height * sy);
}

const paintedHeads = new Map();
function paintedHead(team, atlas, module, hex) {
  const key = `${team}/${module.id}/${hex}`;
  if (paintedHeads.has(key)) return paintedHeads.get(key);
  const [, , width, height] = module.rect;
  const canvas = artCanvas(width, height);
  const ctx = canvas.getContext('2d');
  drawPart(ctx, atlas, module, 0, 0, 1);
  const data = ctx.getImageData(0, 0, width, height);
  const channels = hex.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16));
  for (let y = 0; y < height; y++) {
    // Keep the original mouthguard and chin. Blend the painted shell into the visor.
    const coverage = Math.min(1, Math.max(0, (.84 - y / height) / .16));
    if (!coverage) break;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (!data.data[offset + 3]) continue;
      const light = (data.data[offset] * .24 + data.data[offset + 1] * .65 + data.data[offset + 2] * .11) / 255;
      const highlight = Math.max(0, (light - .53) / .47) * .68;
      for (let c = 0; c < 3; c++) {
        const shaded = channels[c] * (.44 + .65 * light) + 10 * light;
        const color = shaded + (255 - shaded) * highlight;
        data.data[offset + c] += (color - data.data[offset + c]) * coverage;
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  paintedHeads.set(key, canvas);
  return canvas;
}

export function moduleGraphic(team, module, hex) {
  const canvas = artCanvas(120, 94);
  atlases[team].then(atlas => {
    const ctx = canvas.getContext('2d');
    if (!atlas || !ctx) return;
    ctx.imageSmoothingQuality = 'high';
    const [, , width, height] = module.rect;
    const scale = Math.min(110 / width, 86 / height);
    const x = (120 - width * scale) / 2;
    const y = (94 - height * scale) / 2;
    if (MODULES.head.includes(module)) {
      ctx.drawImage(paintedHead(team, atlas, module, hex), x, y, width * scale, height * scale);
    } else {
      drawPart(ctx, atlas, module, x, y, scale);
    }
  });
  return canvas;
}

export function assembledRobot(team, kit, hex) {
  const canvas = artCanvas(240, 330);
  atlases[team].then(atlas => {
    const ctx = canvas.getContext('2d');
    if (!atlas || !ctx) {
      const fallback = new Image();
      fallback.src = `./assets/${team}.webp`;
      fallback.alt = '';
      fallback.draggable = false;
      canvas.replaceWith(fallback);
      return;
    }
    ctx.imageSmoothingQuality = 'high';
    const head = MODULES.head.find(part => part.id === kit.head);
    const body = MODULES.body.find(part => part.id === kit.body);
    const legs = MODULES.legs.find(part => part.id === kit.legs);
    const neck = 89;
    const waist = 205;
    const foot = 322;
    const center = 120;

    const legsScale = (foot - waist) / (legs.rect[3] - legs.joint[1]);
    const legsWidthScale = legsScale * (legs.spread || 1);
    drawPart(ctx, atlas, legs, center - legs.joint[0] * legsWidthScale,
      waist - legs.joint[1] * legsScale, legsWidthScale, legsScale);

    const bodyScale = (waist - neck) / body.reach;
    drawPart(ctx, atlas, body, center - body.joint[0] * bodyScale, neck - body.joint[1] * bodyScale, bodyScale);
    const [, , width, height] = head.rect;
    ctx.drawImage(paintedHead(team, atlas, head, hex),
      center - head.joint[0] * head.scale, neck + 8 - head.joint[1] * head.scale,
      width * head.scale, height * head.scale);
  });
  return canvas;
}
