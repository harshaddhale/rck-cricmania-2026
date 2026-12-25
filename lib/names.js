const TITLES = ['dr', 'mr', 'mrs', 'ms', 'md', 'jr', 'sr', 'smt', 'rtn', 'rtr', 'adv'];

/** Writes a name in Title Case: "SUBHASH G KUTTE" and "subhash g kutte" both become "Subhash G Kutte". */
export function titleCase(name) {
  const mixed = /\p{Ll}/u.test(name) && /\p{Lu}/u.test(name);
  return name.split(' ').map(word => {
    const lower = word.toLowerCase();
    if (!TITLES.includes(lower)) {
      if (/^[b-df-hj-np-tv-xz]{2,3}$/.test(lower)) return word.toUpperCase(); // no vowels, so initials, such as SK
      if (mixed && /^(\p{Lu}{2}|\p{Lu}\p{Ll}+(\p{Lu}\p{Ll}+)+)$/u.test(word)) return word; // written on purpose, such as AB or McDonald
    }
    // A new part starts the word, or follows a dot, a hyphen, a bracket or an apostrophe, as in A.B., Anne-Marie and D'Souza.
    return lower.replace(/(^|[.\-(]|['’](?=\p{L}{2}))(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
  }).join(' ');
}

/** Converts the names of players who registered before names were saved in Title Case. */
export async function tidyNames(sql, players) {
  for (const p of players) {
    const name = titleCase(p.name);
    if (name === p.name) continue;
    await sql`UPDATE players SET name = ${name} WHERE id = ${p.id} AND name = ${p.name}`;
    p.name = name;
  }
  return players;
}
