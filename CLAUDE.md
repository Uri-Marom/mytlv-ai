# myTLV.ai — Claude Code Project Guide

## Project overview

Tel Aviv events calendar app. The frontend is a self-contained React SPA with all event data embedded as a JS constant (`DB`). No backend or API is required at runtime.

## Directory structure

```
tlv-events/
├── src/
│   ├── App.jsx          # Entire React frontend (single component, ~1700 lines)
│   └── main.jsx         # Vite entry point
├── mytlv-app.jsx        # Source copy of the component (kept for reference)
├── index.html           # Vite HTML shell
├── vite.config.js       # Vite + React plugin config
├── package.json
│
├── run_pipeline.py      # Main pipeline runner — scrape + DB load + similarity
├── scraper_sta.py       # Secret Tel Aviv scraper
├── scraper_entrio.py    # Entrio scraper
├── scraper_bandsintown.py # Bandsintown scraper
├── scraper_goout.py     # go-out.co JSON API — parties/clubs (Moonchild, Jimmy Who, Art Club…)
├── scraper_tickchak.py  # Tickchak LIVE — shows from most Israeli box offices (Zappa, Shablul…)
├── dedupe.py            # Marks duplicate events (duplicate_of) after each refresh
├── venues.py            # Canonical venue registry: aliases → name, hood, style (kind/vibes/size)
├── seed_data.py         # 27 real TLV events seeded into SQLite
├── schema.sql           # Postgres schema (used when DATABASE_URL is set)
└── mytlv.db             # SQLite database with live event data
```

## Local development

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # production build → dist/
```

## Running the scrapers

The pipeline writes to SQLite by default. Set `SQLITE_PATH` to override the DB location.

```bash
# Full scrape + DB load
python run_pipeline.py

# Load seed data only (no network requests)
python run_pipeline.py --seed-only

# Recompute similarity scores only
python run_pipeline.py --similarity
```

To use Postgres instead of SQLite, set `DATABASE_URL` in the environment and run `schema.sql` once:

```bash
psql $DATABASE_URL -f schema.sql
DATABASE_URL=postgres://... python run_pipeline.py
```

## "Update now" button (in-app refresh)

The header button triggers a full re-scrape of every source into Neon and shows
a live progress bar.

```
App  ──POST /api/refresh──▶  api/refresh.js
                              ├─ inserts a row in `refresh_runs` (status=queued)
                              └─ dispatches .github/workflows/refresh.yml (run_id input)
                                        │
                          refresh_all.py runs each source, upserting into Neon and
                          updating `refresh_runs.steps` after every source
                                        │
App  ──GET /api/refresh (poll 2s)──▶  progress → bar + per-source chips
                          on finish the app re-fetches /api/events
```

Scraping runs on a GitHub runner, not in a Vercel function, because Barby,
Levontin 7, Hameretz 2, Beit Radical, Tmuna and Entrio need Playwright/Chromium
and more than the function time limit.

Required config:

| Where  | Key                    | Value |
|--------|------------------------|-------|
| Vercel | `GITHUB_REPO`          | `Uri-Marom/mytlv-ai` |
| Vercel | `GITHUB_REFRESH_TOKEN` | fine-grained PAT, Actions: read & write |
| GitHub | `DATABASE_URL`         | Neon connection string (repo secret) |
| GitHub | `FB_USER_TOKEN`        | optional — Facebook source is skipped without it |

Every source's `venue_name` goes through `venues.canonical_venue()` in
`refresh_all._norm`, so "מועדון הבארבי", "Barby" and "Kibbutz Galuyot Rd 52" all
become `Barby`. At the end of every refresh `dedupe.py` groups listings of the
same night (same venue + close time, or a near-identical title when the venue
differs or is missing) and sets `duplicate_of` on all but the best row;
api/events.js serves only `duplicate_of IS NULL`. Inspect with
`python dedupe.py --dry-run`. The same step re-applies the venue registry to
rows already in the DB, so a new alias takes effect on the next refresh.

## Taste / personal picks

`venues.py` is exported to `api/_venues.js` (run `python venues.py` after
editing the registry). `api/events.js` tags each event with `venue_kind`,
`vibes` and one user-facing `style` (`styleOf`): indie · underground · jazz ·
bars · concerts · mainstream · standup · stage · talks.

In the app (`src/App.jsx`, all in localStorage `mytlv_prefs`):
- first visit shows the taste panel: styles, favourite venues, picks per day;
- "My picks" shows the top-N events per day that score > 0 (`scoreEvent`),
  with "+ N more" to expand a day; search or a category pill shows everything;
- ♥ / ✕ store a signal (venue, style, tags, title words) per event and
  `buildModel` turns them into weights, so learning outlives the event;
  the toast offers "★ favourite venue", "hide venue", "less <style>", undo. Add a venue (or an
alias) to `venues.py` when a new raw name shows up. The scheduled run also
re-enables the workflow, because GitHub disables cron workflows after 60 days
without a commit.

Run the same refresh from the CLI:

```bash
source .env.local && python refresh_all.py                 # all sources
source .env.local && python refresh_all.py --only venue_ozen,secret_tel_aviv
source .env.local && python refresh_all.py --http-only     # skip browser sources
```

The workflow also runs daily at 04:00 UTC.

## Updating the frontend with new events

1. Run `python run_pipeline.py` to refresh the SQLite DB.
2. Export the events as JSON and paste into the `DB` constant at the top of `src/App.jsx`.
3. Commit and redeploy (see below).

## Redeploying to Vercel

```bash
# Preview deploy
vercel

# Production deploy
vercel --prod
```

Live URL: **https://tlv-events.vercel.app**

The project is linked to Vercel via `.vercel/project.json` (not committed — add to `.gitignore` if needed).

## GitHub

Repository: https://github.com/Uri-Marom/mytlv-ai
