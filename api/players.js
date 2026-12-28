import { run } from '../lib/run.js';
import { listPlayers, framePlayer, editPlayer, markIconPlayer, deletePlayer } from '../lib/players.js';

export const GET = run(listPlayers);
export const PATCH = run(framePlayer);
export const POST = run(editPlayer);
export const PUT = run(markIconPlayer);
export const DELETE = run(deletePlayer);
