import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const HOURS = 12;
const NAME = '__Host-admin';
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
// Signed with the password, so changing ADMIN_PASSWORD signs everyone out.
const sign = (expires, password) => createHmac('sha256', password).update('admin:' + expires).digest('hex');
const cookie = (value, age) => `${NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

export function signedIn(request, password) {
  if (!password) return false;
  const value = (request.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(NAME + '='))?.slice(NAME.length + 1) || '';
  const [expires, mac] = value.split('.');
  return Boolean(mac) && Number(expires) > Date.now() && same(mac, sign(expires, password));
}

export async function signIn(request, password) {
  if (!password) return Response.json({ message: "The admin password hasn't been set in Vercel yet." }, { status: 503 });
  const given = (await request.json().catch(() => null))?.password;
  if (typeof given !== 'string' || !same(given, password)) {
    await new Promise(r => setTimeout(r, 1000)); // slows down guessing
    return Response.json({ message: 'That password is not right.' }, { status: 401 });
  }
  const expires = Date.now() + HOURS * 3600e3;
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(`${expires}.${sign(expires, password)}`, HOURS * 3600) } });
}

export const signOut = () => Response.json({ ok: true }, { headers: { 'set-cookie': cookie('', 0) } });
