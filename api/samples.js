import { run } from '../lib/run.js';
import { addSamples, removeSamples } from '../lib/samples.js';

export const POST = run(addSamples);
export const DELETE = run(removeSamples);
