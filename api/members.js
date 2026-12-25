import { run } from '../lib/run.js';
import { listMembers } from '../lib/members.js';

export const GET = run(listMembers);
