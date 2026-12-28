# RCK CricMania 2026-27: player registration and teams

- `public/index.html`: the form. Payment happens outside the form; players scan `public/payment-qr-1000-v2.png`, the organisers' UPI code, and upload a screenshot of the payment. The code holds the fee, which the form also shows, so change both together, and give a new code a new file name so that no browser shows the old one.
- `public/faces/`: finds the face in a photo, in the browser, so that lists and cards show the face and torso. The stored photo isn't changed.
- `api/register.js`: saves a registration, unless the player's category is full. The most players for each category (`most` in `lib/rules.js`) are 24 women, 16 men older than 46 and 48 men aged 46 or under, besides the 8 icon players. An icon player counts in none of these, whatever his age. The form keeps the icon players' places with those of the men aged 46 or under, because they are marked after they register. The form asks it which are full, so that nobody pays for a place that isn't there. When all three are full, a page saying that registrations are full takes the form's place. Deleting a player frees their place. Details go to Neon Postgres, pictures to a private Vercel Blob store.
- `public/admin.html`: the admin page at `/admin`. Sign in with `ADMIN_PASSWORD` to view, search, download, correct (name and date of birth) and delete players, and to manage teams.
- The Teams tab of the admin page holds the teams, each with a name, logo, one or two owners, and an icon player. One owner who has registered as a player can be retained by the team for 5,000 points (`RETAIN_POINTS` in `lib/rules.js`), and then isn't drawn in the auction. A second owner goes into the draw. On the Players page, the admin sets which of the men who registered are Icon Players, and each team's icon player is chosen from those. Marking a player doesn't keep him out of the auction, only being in a team does. He is also the captain. All other players are retained owners, or are bought in the auction. A team has at most 12 players, including the icon player, and a player can be in one team.
- `public/auction.html`: the auction screen at `/auction`, for a projector. It shows one random player at a time, for the owners to bid on. `lib/auction.js` draws from everyone who isn't in a team and hasn't been shown yet, each with the same chance. Clicking the winning team below the player, or **Sold**, records who bought the player and the points (`public/sale.js`). The points and places that teams have left are only on the squads screen, because the whole room sees this one.
- `public/squads.html`: the squads screen at `/squads`, to keep open during the auction. It shows every team's players in the places it must fill: 3 females, 2 men older than 46 and 6 open, besides the icon player. Every woman counts as female there, whatever her Rotary membership. It updates by itself after each sale. Click a player there to correct or undo a sale. Each team starts with 100,000, and its card shows what is left. The rules are in `lib/rules.js`. A team can never have more than that in a group.
- `public/members.html`: the public list of registered members at `/members`, which needs no sign-in. `lib/members.js` sends it only each member's CM number, name and player type (their playing style). Never add other details there. Sample players aren't shown.
- `public/menu.js`: the left side menu of the admin and squads pages, which can be collapsed to icons. The auction screen, the form and the public members list have none.
- `public/style.css`: the colours, buttons, fields, cards and dark glow panels that every page shares. Each page adds only its own layout.
- Add sample data, at the bottom of the admin page, adds made-up players and teams for testing (`lib/samples.js`). Remove sample data takes out only those.
- `api/players.js`, `api/teams.js`, `api/auction.js`, `api/squads.js` and `api/session.js`: the data and sign-in behind the admin page.

## Put it live on Vercel

1. In Vercel, choose Add New > Project and import this repository. Keep the default settings.
2. In the project's Storage tab, create a **Neon** Postgres database and a **Blob** store with access set to **Private** (this can't be changed later). Connect both to the project, including Production.
3. In Settings > Environment Variables, add `ADMIN_PASSWORD` for Production, with a long password of your own.
4. Redeploy from the Deployments tab, so that the new settings apply.

Every push to `main` then deploys by itself. Never put passwords or player details in this repository.

The database tables are created the first time they are needed. Run the tests with `npm install && npm test`.
