// /api/refresh — powers the app's "Update now" button.
//
//   GET  ?run_id=N   → progress of that run (latest run when omitted)
//   POST             → starts a refresh, returns the new run
//
// The scraping itself runs in the GitHub Actions workflow (.github/workflows/
// refresh.yml) because several venue scrapers need a headless browser and more
// than a function's worth of runtime. This endpoint creates the run row,
// dispatches the workflow, and serves the progress that refresh_all.py writes
// into the `refresh_runs` table as it goes.
//
// Env required: DATABASE_URL, GITHUB_REPO (owner/repo), GITHUB_REFRESH_TOKEN
// (fine-grained PAT with Actions: read & write on that repo).

import { neon } from "@neondatabase/serverless";

const COOLDOWN_SEC = 120;   // min gap between runs
const STALE_SEC    = 2400;  // a run still "running" after this is presumed dead
const WORKFLOW     = "refresh.yml";

// Mirrors SOURCES in refresh_all.py — used to seed the step list so the UI can
// draw the full checklist before the workflow starts reporting.
const SOURCES = [
  { id: "secret_tel_aviv",   label: "Secret Tel Aviv" },
  { id: "venue_hangar11",    label: "Hangar 11" },
  { id: "venue_ozen",        label: "Ozen Bar" },
  { id: "venue_teder",       label: "Teder" },
  { id: "facebook",          label: "Facebook Pages" },
  { id: "venue_barby",       label: "Barby" },
  { id: "venue_levontin7",   label: "Levontin 7" },
  { id: "venue_hameretz2",   label: "Hameretz 2" },
  { id: "venue_beit_radical",label: "Beit Radical" },
  { id: "venue_tmuna",       label: "Tmuna Theater" },
  { id: "entrio",            label: "Entrio" },
];

async function ensureSchema(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS refresh_runs (
      id              SERIAL PRIMARY KEY,
      status          TEXT NOT NULL DEFAULT 'queued',
      trigger         TEXT,
      mode            TEXT,
      started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at     TIMESTAMPTZ,
      total_steps     INT  NOT NULL DEFAULT 0,
      done_steps      INT  NOT NULL DEFAULT 0,
      events_upserted INT  NOT NULL DEFAULT 0,
      current_label   TEXT,
      steps           JSONB NOT NULL DEFAULT '[]'::jsonb,
      error           TEXT
    )`;
}

function shape(row) {
  if (!row) return null;
  let { status, error } = row;
  const age = Number(row.age_sec || 0);

  // Don't let the UI spin forever if a run stops reporting.
  if ((status === "queued" || status === "running") && age > STALE_SEC) {
    status = "error";
    error = error || "refresh timed out";
  }

  return {
    run_id: row.id,
    status,
    mode: row.mode,
    trigger: row.trigger,
    started_at: row.started_at,
    finished_at: row.finished_at,
    total_steps: row.total_steps,
    done_steps: row.done_steps,
    pct: row.total_steps ? Math.round((100 * row.done_steps) / row.total_steps) : 0,
    events_upserted: row.events_upserted,
    current_label: row.current_label,
    steps: row.steps || [],
    error,
    age_sec: Math.round(age),
    since_finish_sec: Math.round(Number(row.since_finish_sec || 0)),
  };
}

async function getRun(sql, runId) {
  const rows = runId
    ? await sql`
        SELECT id, status, mode, trigger, started_at, finished_at,
               total_steps, done_steps, events_upserted, current_label, steps, error,
               EXTRACT(EPOCH FROM (NOW() - started_at)) AS age_sec,
               EXTRACT(EPOCH FROM (NOW() - COALESCE(finished_at, NOW()))) AS since_finish_sec
        FROM refresh_runs WHERE id = ${runId}`
    : await sql`
        SELECT id, status, mode, trigger, started_at, finished_at,
               total_steps, done_steps, events_upserted, current_label, steps, error,
               EXTRACT(EPOCH FROM (NOW() - started_at)) AS age_sec,
               EXTRACT(EPOCH FROM (NOW() - COALESCE(finished_at, NOW()))) AS since_finish_sec
        FROM refresh_runs ORDER BY id DESC LIMIT 1`;
  return shape(rows[0]);
}

async function dispatchWorkflow(runId) {
  const repo  = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_REFRESH_TOKEN;
  const ref   = process.env.GITHUB_REF_NAME || "main";

  const r = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref, inputs: { run_id: String(runId) } }),
    }
  );
  if (!r.ok) {
    throw new Error(`GitHub dispatch failed (${r.status}): ${(await r.text()).slice(0, 200)}`);
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(204).end();

  const sql = neon(process.env.DATABASE_URL);

  try {
    await ensureSchema(sql);

    if (req.method === "GET") {
      const runId = req.query?.run_id ? Number(req.query.run_id) : null;
      const run = await getRun(sql, runId);
      return res.status(200).json(run || { status: "idle", steps: [], pct: 0 });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "method not allowed" });

    if (!process.env.GITHUB_REPO || !process.env.GITHUB_REFRESH_TOKEN) {
      return res.status(501).json({
        status: "error",
        error: "Refresh is not configured — set GITHUB_REPO and GITHUB_REFRESH_TOKEN",
      });
    }

    const force = req.query?.force === "1" || req.query?.force === "true";
    const latest = await getRun(sql, null);

    if (latest && !force) {
      // Already running → just hand back the run in progress.
      if (latest.status === "queued" || latest.status === "running") {
        return res.status(200).json(latest);
      }
      if (latest.since_finish_sec < COOLDOWN_SEC) {
        return res.status(429).json({ ...latest, cooldown: COOLDOWN_SEC - latest.since_finish_sec });
      }
    }

    const steps = SOURCES.map(s => ({ ...s, status: "pending", count: 0, note: null }));
    const [created] = await sql`
      INSERT INTO refresh_runs (status, trigger, mode, total_steps, steps)
      VALUES ('queued', 'app', 'github', ${steps.length}, ${JSON.stringify(steps)}::jsonb)
      RETURNING id`;
    const runId = created.id;

    try {
      await dispatchWorkflow(runId);
    } catch (e) {
      await sql`
        UPDATE refresh_runs
        SET status = 'error', error = ${String(e.message).slice(0, 300)}, finished_at = NOW()
        WHERE id = ${runId}`;
      return res.status(502).json(await getRun(sql, runId));
    }

    return res.status(202).json(await getRun(sql, runId));
  } catch (e) {
    return res.status(500).json({ status: "error", error: String(e.message).slice(0, 300) });
  }
}
