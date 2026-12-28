import { today } from './age.js';

/**
 * Exactly these 11 players make up a team, besides its icon player. No group can have more. `one` is the category shown for a player,
 * and `full` describes a complete group. `most` is how many the 8 teams need, besides their icon players (ICONS). `who` names the group on the form. */
export const GROUPS = [
  { key: 'female', label: 'Females', one: 'Female', size: 3, full: 'its 3 females', most: 24, who: 'women' },
  { key: 'senior', label: '46+ men', one: '46+', size: 2, full: 'its 2 men aged over 46', most: 16, who: 'men older than 46' },
  { key: 'open', label: 'Open', one: 'Open', size: 6, full: 'its 6 open players', most: 48, who: 'men aged 46 or under' },
];
/** One icon player for each of the 8 teams. Their age doesn't matter: they count in none of the groups above, in a team or in the numbers that can register. */
export const ICONS = 8;
export const PLACES = GROUPS.reduce((n, g) => n + g.size, 0);
const SENIOR_AGE = 47; // 46+ means older than 46: a man aged exactly 46 is still open
/** Men born on this date or earlier are 46+. */
export const seniorBornBy = date => date.slice(0, 4) - SENIOR_AGE + date.slice(4);

/** The points each team starts with. The icon player isn't bought, so costs nothing. */
export const BUDGET = 100000;

/** What a team pays to keep an owner as a player. It can keep only one: a second owner goes into the draw. */
export const RETAIN_POINTS = 5000;

/** Every woman is in the female group, whatever her age or Rotary membership. Men are 46+ or open. The registration form (index.html) shows the same category. */
export function groupOf({ gender, dob }, date) {
  if (gender === 'Female') return 'female';
  return dob <= seniorBornBy(date) ? 'senior' : 'open';
}
export const categoryOf = player => GROUPS.find(g => g.key === groupOf(player, today())).one;
