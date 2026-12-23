import { neon } from '@neondatabase/serverless';
import { get, put, del } from '@vercel/blob';

/** Connects an admin action to the live database, picture storage and password. */
export const run = action => async request => {
  try {
    const url = process.env.DATABASE_URL;
    return await action(request, { sql: url && neon(url), get, put, del, password: process.env.ADMIN_PASSWORD });
  } catch (err) {
    console.error(err);
    return Response.json({ message: 'Something went wrong. Please try again.' }, { status: 500 });
  }
};
