import { signIn, signOut } from '../lib/session.js';

export const POST = request => signIn(request, process.env.ADMIN_PASSWORD);
export const DELETE = () => signOut();
