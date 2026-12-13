export const colors = {
  red: { name: 'Красный', hex: '#ef494f' },
  orange: { name: 'Оранжевый', hex: '#f68a34' },
  yellow: { name: 'Жёлтый', hex: '#f8d349' },
  green: { name: 'Зелёный', hex: '#48c477' },
  cyan: { name: 'Голубой', hex: '#4bd9f4' },
  blue: { name: 'Синий', hex: '#526cf1' },
  violet: { name: 'Фиолетовый', hex: '#ab63f1' },
  white: { name: 'Белый', hex: '#f2f5fc' },
  black: { name: 'Чёрный', hex: '#232738' },
};

export const robotParts = ['head', 'body', 'legs'];

export function defaultRobot(team) {
  return { color: team === 'blue' ? 'cyan' : 'red', head: 0, body: 0, legs: 0 };
}

export function readRobot(value) {
  if (!value || typeof value.color !== 'string' || !Object.hasOwn(colors, value.color) ||
      !robotParts.every(part => [0, 1, 2].includes(value[part]))) return null;
  const { color, head, body, legs } = value;
  return { color, head, body, legs };
}
