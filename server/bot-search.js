import { parentPort } from 'node:worker_threads';
import { botAction } from '../bot.js';

parentPort.on('message', ({ position, recentPositions }) => {
  parentPort.postMessage(botAction(position, Math.random, { recentPositions }));
});
