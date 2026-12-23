import { neon } from '@neondatabase/serverless';
import { get } from '@vercel/blob';
import { players } from '../lib/players.js';

export async function GET(request) {
  const url = process.env.DATABASE_URL;
  return players(request, { sql: url && neon(url), get, password: process.env.ADMIN_PASSWORD });
}
