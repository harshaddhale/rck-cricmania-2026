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
  payment_mode text NOT NULL, -- always Online now; players from when cash was offered may have Cash, and no payment picture
  crop jsonb,
  icon_player boolean NOT NULL DEFAULT false, -- set by the admin: only these players can be chosen as a team's icon player
  UNIQUE (whatsapp, name_key)
)`;
const teams = sql => sql`CREATE TABLE IF NOT EXISTS teams (
  id serial PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  owner text NOT NULL,
  owner2 text,
  owner_player int REFERENCES players ON DELETE SET NULL,
  owner2_player int REFERENCES players ON DELETE SET NULL,
  logo text,
  captain int REFERENCES players ON DELETE SET NULL,
  icon int REFERENCES players ON DELETE SET NULL
)`;
// player_id is the primary key, so a player can only ever be in one team. points is what the team paid for the player, once entered.
// retained marks an owner whom the team kept as a player instead of buying them in the auction.
const teamPlayers = sql => sql`CREATE TABLE IF NOT EXISTS team_players (
  player_id int PRIMARY KEY REFERENCES players ON DELETE CASCADE,
  team_id int NOT NULL REFERENCES teams ON DELETE CASCADE,
  points int,
  retained boolean NOT NULL DEFAULT false
)`;
// The players shown in the auction. Each player, and each turn, can be there only once.
const auctionDraws = sql => sql`CREATE TABLE IF NOT EXISTS auction_draws (
  player_id int PRIMARY KEY REFERENCES players ON DELETE CASCADE,
  turn int NOT NULL UNIQUE
)`;

// For tables made by earlier versions. Everyone registered before cash was offered sent a screenshot, so they paid online.
const addPlayerColumns = sql => sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS crop jsonb,
  ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'Online', ALTER COLUMN payment DROP NOT NULL`;
const addTeamColumns = sql => sql`ALTER TABLE IF EXISTS teams ADD COLUMN IF NOT EXISTS captain int REFERENCES players ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS icon int REFERENCES players ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS owner2 text,
  ADD COLUMN IF NOT EXISTS owner_player int REFERENCES players ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS owner2_player int REFERENCES players ON DELETE SET NULL`;
const addSales = sql => sql`ALTER TABLE IF EXISTS team_players ADD COLUMN IF NOT EXISTS points int, ADD COLUMN IF NOT EXISTS retained boolean NOT NULL DEFAULT false`;

// Icon players chosen for a team before players could be marked are marked too. One statement, so that the column never exists without them.
const addIconPlayers = sql => sql`DO $$ BEGIN
  ALTER TABLE players ADD COLUMN IF NOT EXISTS icon_player boolean NOT NULL DEFAULT false;
  UPDATE players SET icon_player = true WHERE NOT icon_player AND id IN (SELECT icon FROM teams);
END $$`;

// The first live version limited teams to ten numbered slots. A table made by it still requires a slot.
const freeSlots = sql => sql`ALTER TABLE teams ALTER COLUMN slot DROP NOT NULL`;

const createTables = async sql => {
  for (const create of [players, teams, teamPlayers, auctionDraws]) {
    try {
      await create(sql);
    } catch (e) {
      if (!['23505', '42P07'].includes(e.code)) throw e; // another request created it first
    }
  }
};

function repairFor(err) {
  if (err.code === '42P01') return createTables; // table does not exist
  if (err.code === '42703') return async sql => { await createTables(sql); await addPlayerColumns(sql); await addTeamColumns(sql); await addSales(sql); await addIconPlayers(sql); }; // column does not exist
  if (err.code === '23502' && err.column === 'slot') return freeSlots;
}

/** Runs a query, and creates or updates the tables the first time that is needed. */
export async function withTables(sql, query) {
  for (let repairs = 0; ; repairs++) {
    try {
      return await query();
    } catch (err) {
      const repair = repairs < 3 && repairFor(err);
      if (!repair) throw err;
      await repair(sql);
    }
  }
}
