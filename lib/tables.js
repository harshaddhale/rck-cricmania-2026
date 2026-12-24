const players = sql => sql`CREATE TABLE IF NOT EXISTS players (
  id serial PRIMARY KEY,
  registered_at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  name_key text NOT NULL,
  dob text NOT NULL,
  gender text NOT NULL,
  whatsapp text NOT NULL,
  membership text NOT NULL,
  style text NOT NULL,
  size text NOT NULL,
  photo text NOT NULL,
  payment text,
  payment_mode text NOT NULL,
  crop jsonb,
  UNIQUE (whatsapp, name_key)
)`;
const teams = sql => sql`CREATE TABLE IF NOT EXISTS teams (
  id serial PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  owner text NOT NULL,
  logo text,
  captain int REFERENCES players ON DELETE SET NULL
)`;
// player_id is the primary key, so a player can only ever be in one team.
const teamPlayers = sql => sql`CREATE TABLE IF NOT EXISTS team_players (
  player_id int PRIMARY KEY REFERENCES players ON DELETE CASCADE,
  team_id int NOT NULL REFERENCES teams ON DELETE CASCADE
)`;

// For tables made by earlier versions. Everyone registered before cash was offered sent a screenshot, so they paid online.
const addPlayerColumns = sql => sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS crop jsonb,
  ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'Online', ALTER COLUMN payment DROP NOT NULL`;
const addTeamColumns = sql => sql`ALTER TABLE IF EXISTS teams ADD COLUMN IF NOT EXISTS captain int REFERENCES players ON DELETE SET NULL`;

/** Runs a query, and creates or updates the tables the first time that is needed. */
export async function withTables(sql, query) {
  try {
    return await query();
  } catch (err) {
    if (err.code === '42703') { // column does not exist
      await addPlayerColumns(sql);
      await addTeamColumns(sql);
      return query();
    }
    if (err.code !== '42P01') throw err; // 42P01: table does not exist
    for (const create of [players, teams, teamPlayers]) {
      try {
        await create(sql);
      } catch (e) {
        if (!['23505', '42P07'].includes(e.code)) throw e; // another request created it first
      }
    }
    return query();
  }
}
