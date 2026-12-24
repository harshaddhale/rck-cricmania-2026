import { run } from '../lib/run.js';
import { showAuction, drawPlayer, restartAuction } from '../lib/auction.js';

export const GET = run(showAuction);
export const POST = run(drawPlayer);
export const DELETE = run(restartAuction);
