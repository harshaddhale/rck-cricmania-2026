import { ageOn, today } from './age.js';

/**
 * Exactly these 11 players make up a team, besides its icon player. No group can have more. `one` is the category shown for a player,
 * and `full` describes a complete group. */
export const GROUPS = [
  { key: 'female', label: 'Females', one: 'Female', size: 3, full: 'its 3 females' },
  { key: 'senior', label: '50+ men', one: '50+', size: 2, full: 'its 2 men aged over 50' },
  { key: 'open', label: 'Open', one: 'Open', size: 6, full: 'its 6 open players' },
];
export const PLACES = GROUPS.reduce((n, g) => n + g.size, 0);
const SENIOR_AGE = 51; // 50+ means older than 50: a man aged exactly 50 is still open

/** The points each team starts with. The icon player isn't bought, so costs nothing. */
export const BUDGET = 100000;

/** What a team pays to keep an owner as a player. It can keep only one: a second owner goes into the draw. */
export const RETAIN_POINTS = 5000;

/** Every woman is in the female group, whatever her age or Rotary membership. Men are 50+ or open. The registration form (index.html) shows the same category. */
export function groupOf({ gender, dob }, date) {
  if (gender === 'Female') return 'female';
  return ageOn(dob, date) >= SENIOR_AGE ? 'senior' : 'open';
}
export const categoryOf = player => GROUPS.find(g => g.key === groupOf(player, today())).one;
