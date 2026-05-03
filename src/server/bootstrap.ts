import { startHttpServer } from "./http.js";

export interface BootstrapOptions {
  workspace: string;
  artifact: string;
  port: number;
}

export async function bootstrap(opts: BootstrapOptions): Promise<void> {
  const server = await startHttpServer(opts);

  const localUrl = `http://localhost:${opts.port}/`;
  console.log("");
  console.log("openhuddle session started");
  console.log(`  Workspace:  ${opts.workspace}`);
  console.log(`  Artifact:   ${opts.artifact}`);
  console.log(`  Local:      ${localUrl}`);
  console.log(`  Share:      (auto-tunnel not yet implemented — M4)`);
  console.log("");
  console.log("Press Ctrl+C to stop.");

  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      console.log("\nshutting down...");
      server.close(() => resolve());
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
