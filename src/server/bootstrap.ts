import { startHttpServer } from "./http.js";
import { EventLog } from "./event-log.js";
import { Session } from "./session.js";
import { WSGateway } from "./ws.js";
import { ensureSessionDir } from "../shared/data-dir.js";
import { newSessionId, newSessionToken } from "../shared/ids.js";

export interface BootstrapOptions {
  workspace: string;
  artifact: string;
  port: number;
}

export async function bootstrap(opts: BootstrapOptions): Promise<void> {
  const sessionId = newSessionId();
  const token = newSessionToken();

  const eventLogPath = await ensureSessionDir(sessionId);
  const log = new EventLog(eventLogPath);
  await log.open();

  const session = new Session({
    sessionId,
    workspace: opts.workspace,
    artifact: opts.artifact,
    token,
    log,
  });
  await session.appendSessionCreated();

  const httpServer = await startHttpServer(opts);
  const wsGateway = new WSGateway({ httpServer, session });

  const localUrl = `http://localhost:${opts.port}/?token=${encodeURIComponent(token)}`;
  console.log("");
  console.log("openhuddle session started");
  console.log(`  Session ID: ${sessionId}     (use with \`openhuddle resume\` once M6 lands)`);
  console.log(`  Workspace:  ${opts.workspace}`);
  console.log(`  Artifact:   ${opts.artifact}`);
  console.log(`  Local URL:  ${localUrl}`);
  console.log(`  Share URL:  (auto-tunnel not yet implemented — M4)`);
  console.log("");
  console.log("Press Ctrl+C to stop.");

  await new Promise<void>((resolve) => {
    let shuttingDown = false;
    const shutdown = async (): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log("\nshutting down...");
      // Wait for httpServer.close to drain in-flight connections before closing
      // the EventLog handle — otherwise an in-flight WS write can race with the
      // handle close and throw "EventLog not open", losing the event on disk.
      // Force-close active WS connections, wait for their close handlers to
      // finish (so participant_left writes get queued), then wait for the HTTP
      // server itself, then drain pending log writes. Order matters: closing
      // the EventLog before close handlers run would lose the events to EBADF.
      await wsGateway.drain({ forceClose: true });
      await new Promise<void>((closed) => httpServer.close(() => closed()));
      await session.drain();
      try {
        await log.close();
      } catch (e) {
        console.error("error closing event log:", e);
        process.exitCode = 1; // signal abnormal shutdown to operators / CI
      }
      resolve();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
