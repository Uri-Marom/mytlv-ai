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
          return res.end(JSON.stringify({ events: rows.map(e => shape(e)), updated: new Date().toISOString() }));
        }
        const r = await fetch("https://tlv-events.vercel.app/api/events");
        res.end(await r.text());
      });
      // Kept in memory while the dev server runs; the owner key is "dev".
      const asked = [];
      server.middlewares.use("/api/requests", async (req, res) => {
        let body = ""; for await (const c of req) body += c;
        const d = body ? JSON.parse(body) : {};
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST") {
          asked.push({ id: asked.length + 1, ...d, asks: 1, status: "open", note: null, created_at: new Date() });
          res.statusCode = 201; return res.end("{}");
        }
        if (req.headers.authorization !== "Bearer dev") { res.statusCode = 401; return res.end("{}"); }
        if (req.method === "PATCH") asked.find(x => x.id === d.id).status = d.status;
        res.end(JSON.stringify({ requests: asked }));
      });
      for (const path of ["/api/past", "/api/around"])
        server.middlewares.use(path, async (req, res) => {
          const r = await fetch(`https://tlv-events.vercel.app${req.originalUrl}`);
          res.statusCode = r.status; res.setHeader("Content-Type", "application/json"); res.end(await r.text());
        });
      server.middlewares.use("/api/refresh", (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "idle", steps: [], pct: 0 }));
      });
    },
  };
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
export default defineConfig({ define: { __VERSION__: JSON.stringify(version.replace(/\.0$/, "")) }, plugins: [react(), devApi()] });
