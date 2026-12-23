import { neon } from '@neondatabase/serverless';
import { get, del } from '@vercel/blob';
import { listPlayers, deletePlayer } from '../lib/players.js';

const run = action => async request => {
  try {
    const url = process.env.DATABASE_URL;
    return await action(request, { sql: url && neon(url), get, del, password: process.env.ADMIN_PASSWORD });
  } catch (err) {
    console.error(err);
    return Response.json({ message: 'Something went wrong. Please try again.' }, { status: 500 });
  }
};

export const GET = run(listPlayers);
export const DELETE = run(deletePlayer);
