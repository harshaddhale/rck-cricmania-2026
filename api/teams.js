import { run } from '../lib/run.js';
import { createTeam, updateTeam, changePlayers, deleteTeam } from '../lib/teams.js';

export const POST = run(createTeam);
export const PUT = run(updateTeam);
export const PATCH = run(changePlayers);
export const DELETE = run(deleteTeam);
