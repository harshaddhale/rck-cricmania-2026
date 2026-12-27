import { run } from '../lib/run.js';
import { listPlayers, framePlayer, markIconPlayer, deletePlayer } from '../lib/players.js';

export const GET = run(listPlayers);
export const PATCH = run(framePlayer);
export const PUT = run(markIconPlayer);
export const DELETE = run(deletePlayer);
