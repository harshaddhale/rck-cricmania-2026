import { run } from '../lib/run.js';
import { listPlayers, framePlayer, deletePlayer } from '../lib/players.js';

export const GET = run(listPlayers);
export const PATCH = run(framePlayer);
export const DELETE = run(deletePlayer);
