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

function artCanvas(width, height, hue) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.setProperty('--sprite-hue', `${hue}deg`);
  return canvas;
}

function drawPart(ctx, atlas, module, x, y, sx, sy = sx) {
  const [left, top, width, height] = module.rect;
  ctx.drawImage(atlas, left, top, width, height, x, y, width * sx, height * sy);
}

export function moduleGraphic(team, module, hue) {
  const canvas = artCanvas(120, 94, hue);
  atlases[team].then(atlas => {
    const ctx = canvas.getContext('2d');
    if (!atlas || !ctx) return;
    ctx.imageSmoothingQuality = 'high';
    const [, , width, height] = module.rect;
    const scale = Math.min(110 / width, 86 / height);
    drawPart(ctx, atlas, module, (120 - width * scale) / 2, (94 - height * scale) / 2, scale);
  });
  return canvas;
}

export function assembledRobot(team, kit, hue) {
  const canvas = artCanvas(240, 330, hue);
  atlases[team].then(atlas => {
    const ctx = canvas.getContext('2d');
    if (!atlas || !ctx) {
      const fallback = new Image();
      fallback.src = `./assets/${team}.webp`;
      fallback.alt = '';
      fallback.draggable = false;
      fallback.style.setProperty('--sprite-hue', `${hue}deg`);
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
    drawPart(ctx, atlas, head, center - head.joint[0] * head.scale, neck + 8 - head.joint[1] * head.scale, head.scale);
  });
  return canvas;
}
