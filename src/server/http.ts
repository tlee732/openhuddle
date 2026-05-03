// HTTP server: serves the built web client + a /health probe.
// WebSocket upgrades are owned by WSGateway via httpServer.on("upgrade", ...).

import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BootstrapOptions } from "./bootstrap.js";

const HERE = dirname(fileURLToPath(import.meta.url));

// web/dist sits as a sibling of either src/ (dev) or dist/ (compiled). Try both.
function findWebDist(): string | null {
  const candidates = [
    resolve(process.cwd(), "web/dist"),
    resolve(HERE, "../../web/dist"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

const MISSING_BUILD_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>openhuddle</title>
<style>body{font-family:ui-sans-serif,system-ui,sans-serif;max-width:520px;margin:6rem auto;padding:0 1rem;color:#222;line-height:1.5}h1{font-size:1.3rem}code{background:#eee;padding:1px 6px;border-radius:3px;font-family:ui-monospace,monospace}</style>
</head>
<body>
  <h1>openhuddle</h1>
  <p>The web client hasn't been built yet.</p>
  <p>From the project root, run <code>npm run build:web</code> and reload.</p>
  <p>For development with HMR, run <code>npm run dev:web</code> and open <code>http://localhost:5173/?token=…</code>.</p>
</body>
</html>`;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

export async function startHttpServer(opts: BootstrapOptions): Promise<Server> {
  const webDist = findWebDist();

  const server = createServer(async (req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, milestone: "M1b" }));
      return;
    }

    if (!webDist) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(MISSING_BUILD_HTML);
      return;
    }

    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const candidate = normalize(join(webDist, requestedPath));
    // Path-traversal guard: candidate must stay under webDist.
    if (!candidate.startsWith(webDist)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }

    let filePath = candidate;
    let content: Buffer;
    try {
      content = await readFile(filePath);
    } catch {
      // SPA fallback: unknown path → serve index.html so client-side routing works.
      try {
        filePath = join(webDist, "index.html");
        content = await readFile(filePath);
      } catch {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
    }

    const mime = MIME[extname(filePath)] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": mime });
    res.end(content);
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(opts.port, () => {
      server.removeListener("error", reject);
      resolveListen();
    });
  });

  return server;
}
