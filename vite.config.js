import { readFileSync, existsSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Local /api/events: serves .snapshot.json when it exists
// (python refresh_all.py --out .snapshot.json), else the production feed.
function devApi() {
  return {
    name: "fomo-dev-api",
    configureServer(server) {
      server.middlewares.use("/api/events", async (req, res) => {
        res.setHeader("Content-Type", "application/json");
        if (existsSync(".snapshot.json")) {
          const { shape } = await server.ssrLoadModule("/api/_shape.js");
          const rows = JSON.parse(readFileSync(".snapshot.json", "utf8"));
          return res.end(JSON.stringify({ events: rows.map(shape), updated: new Date().toISOString() }));
        }
        const r = await fetch("https://tlv-events.vercel.app/api/events");
        res.end(await r.text());
      });
      server.middlewares.use("/api/requests", (req, res) => { res.statusCode = 201; res.end("{}"); });   // not stored
      server.middlewares.use("/api/refresh", (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "idle", steps: [], pct: 0 }));
      });
    },
  };
}

export default defineConfig({ plugins: [react(), devApi()] });
