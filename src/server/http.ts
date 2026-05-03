import { createServer, type Server } from "node:http";
import type { BootstrapOptions } from "./bootstrap.js";

const HELLO_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>openhuddle</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 540px; margin: 4rem auto; padding: 0 1rem; color: #222; line-height: 1.5; }
    h1 { font-size: 1.4rem; margin-bottom: 0.25rem; }
    .tag { font-size: 0.85rem; color: #888; margin-top: 0; }
    .next { margin-top: 2rem; padding: 1rem; background: #f6f6f6; border-radius: 8px; font-size: 0.9rem; color: #555; }
    code { font-family: ui-monospace, monospace; background: #eee; padding: 1px 5px; border-radius: 3px; }
  </style>
</head>
<body>
  <h1>openhuddle</h1>
  <p class="tag">Session is running. Multi-human chat coming in M1.</p>
  <div class="next">
    <strong>M0 skeleton.</strong> This server is alive but doesn't speak WebSocket yet.
    Try <code>GET /health</code> for a JSON liveness probe.
  </div>
</body>
</html>
`;

export async function startHttpServer(opts: BootstrapOptions): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HELLO_HTML);
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, milestone: "M0" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  return server;
}
