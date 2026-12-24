import { run } from '../lib/run.js';
import { createTeam, updateTeam, setIcon, deleteTeam } from '../lib/teams.js';

export const POST = run(createTeam);
export const PUT = run(updateTeam);
export const PATCH = run(setIcon);
export const DELETE = run(deleteTeam);
