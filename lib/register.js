import { randomUUID } from 'node:crypto';
import { withTables } from './tables.js';

export const OPTIONS = {
  gender: ['Male', 'Female'],
  membership: ['Rotarian', 'Rotaractor', 'Ann', 'RSSK Staff'],
  style: ['Batsman', 'Bowler', 'All Rounder'],
  size: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'],
  paymentMode: ['Online', 'Cash'],
};

// Samples are the players and teams numbered above this. They skip the normal numbering, so they never use up
// a real registration number, and can be removed together.
export const SAMPLES_FROM = 900000;
export const regNo = id => id > SAMPLES_FROM ? 'SAMPLE-' + String(id - SAMPLES_FROM).padStart(2, '0') : 'CM26-' + String(id).padStart(3, '0');

const no = message => ({ ok: false, message });

/** The part of the photo to show, as [x, y, width, height] fractions of it. See public/faces/framing.js. */
export const isCrop = c => Array.isArray(c) && c.length === 4 && c.every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
  c[2] > 0 && c[3] > 0 && c[0] + c[2] < 1.001 && c[1] + c[3] < 1.001;

function toJpeg(dataUrl) {
  const prefix = 'data:image/jpeg;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return null;
  const bytes = Buffer.from(dataUrl.slice(prefix.length), 'base64');
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
}

export function clean(input) {
  // A form opened before cash was offered sends no payment mode, but always a screenshot.
  input = { paymentMode: 'Online', ...(input && typeof input === 'object' ? input : {}) };
  const p = {
    name: String(input.name ?? '').replace(/\s+/g, ' ').trim(),
    dob: String(input.dob ?? ''),
    whatsapp: String(input.whatsapp ?? ''),
  };
  if (p.name.length < 2 || p.name.length > 80 || p.name.includes('\0')) return { error: "Please enter the player's full name." };
  const d = new Date(p.dob + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob) || isNaN(d) || d.toISOString().slice(0, 10) !== p.dob ||
      d > new Date() || d.getUTCFullYear() < 1920) return { error: 'Please check the date of birth.' };
  if (!/^\d{10}$/.test(p.whatsapp)) return { error: 'The WhatsApp number must have 10 digits.' };
  for (const key in OPTIONS) {
    if (!OPTIONS[key].includes(input[key])) return { error: 'Please choose an option for every question.' };
    p[key] = input[key];
  }
  p.photo = toJpeg(input.photo);
  p.payment = p.paymentMode === 'Online' ? toJpeg(input.payment) : null;
  if (!p.photo) return { error: "Please add the player's photo again." };
  if (p.paymentMode === 'Online' && !p.payment) return { error: 'Please add the payment screenshot again.' };
  p.crop = isCrop(input.crop) ? JSON.stringify(input.crop) : null; // without one, the admin page works it out later
  return p;
}

/** Same name and number means the same player. Families may share one number. */
export async function register(input, { sql, put, del }) {
  const p = clean(input);
  if (p.error) return no(p.error);
  const key = p.name.toLowerCase();
  const existing = async () => {
    const [row] = await sql`SELECT id FROM players WHERE whatsapp = ${p.whatsapp} AND name_key = ${key}`;
    return row && no(`This player is already registered with this WhatsApp number. The registration number is ${regNo(row.id)}.`);
  };

  const found = await withTables(sql, existing);
  if (found) return found;

  const id = randomUUID();
  const photo = `photos/${id}.jpg`, payment = p.payment && `payments/${id}.jpg`;
  const paths = [photo, payment].filter(Boolean);
  const store = { access: 'private', contentType: 'image/jpeg' };
  try {
    await Promise.all([put(photo, p.photo, store), payment && put(payment, p.payment, store)]);
    const [row] = await withTables(sql, () => sql`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment, payment_mode, crop)
      VALUES (${p.name}, ${key}, ${p.dob}, ${p.gender}, ${p.whatsapp}, ${p.membership}, ${p.style}, ${p.size}, ${photo}, ${payment}, ${p.paymentMode}, ${p.crop})
      ON CONFLICT (whatsapp, name_key) DO NOTHING RETURNING id`);
    if (row) return { ok: true, regNo: regNo(row.id) };
  } catch (err) {
    await del(paths).catch(() => {});
    throw err;
  }
  await del(paths).catch(() => {});
  return existing();
}
