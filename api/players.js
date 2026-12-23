import { run } from '../lib/run.js';
import { listPlayers, deletePlayer } from '../lib/players.js';

export const GET = run(listPlayers);
export const DELETE = run(deletePlayer);
