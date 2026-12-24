import { run } from '../lib/run.js';
import { showSquads, sellPlayer, undoSale } from '../lib/squads.js';

export const GET = run(showSquads);
export const PUT = run(sellPlayer);
export const DELETE = run(undoSale);
