import { run } from '../lib/run.js';
import { showSquads, savePoints } from '../lib/squads.js';

export const GET = run(showSquads);
export const PATCH = run(savePoints);
