import { neon } from '@neondatabase/serverless';
import { put, del } from '@vercel/blob';
import { register } from '../lib/register.js';

export async function POST(request) {
  let input;
  try {
    input = await request.json();
  } catch {
    return Response.json({ ok: false, message: 'Please try again.' }, { status: 400 });
  }
  try {
    const result = await register(input, { sql: neon(process.env.DATABASE_URL), put, del });
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    console.error(err);
    return Response.json({ ok: false, message: "Your registration couldn't be saved. Please try again in a minute. Your answers are still here." }, { status: 500 });
  }
}
