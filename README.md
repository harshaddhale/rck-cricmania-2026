# RCK CricMania 2026: player registration

- `public/index.html`: the form. Payment happens outside the form; players only upload a screenshot of it.
- `api/register.js`: saves a registration. Details go to Neon Postgres, pictures to a private Vercel Blob store.
- `public/admin.html`: the admin page at `/admin`. Sign in with `ADMIN_PASSWORD` to view, search, download and delete players.
- `api/players.js` and `api/session.js`: the data and sign-in behind the admin page.

## Put it live on Vercel

1. In Vercel, choose Add New > Project and import this repository. Keep the default settings.
2. In the project's Storage tab, create a **Neon** Postgres database and a **Blob** store with access set to **Private** (this can't be changed later). Connect both to the project, including Production.
3. In Settings > Environment Variables, add `ADMIN_PASSWORD` for Production, with a long password of your own.
4. Redeploy from the Deployments tab, so that the new settings apply.

Every push to `main` then deploys by itself. Never put passwords or player details in this repository.

The database table is created on the first registration. Run the tests with `npm install && npm test`.
