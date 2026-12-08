import { botAction } from './bot.js';

self.onmessage = ({ data }) => {
  const { id, position, recentPositions } = data;
  const action = botAction(position, Math.random, { recentPositions });
  self.postMessage({ id, action });
};
