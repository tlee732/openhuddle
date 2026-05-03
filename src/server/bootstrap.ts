import Anthropic from "@anthropic-ai/sdk";
import { startHttpServer } from "./http.js";
import { EventLog } from "./event-log.js";
import { Session } from "./session.js";
import { WSGateway, type AgentService } from "./ws.js";
import { ensureSessionDir } from "../shared/data-dir.js";
import { newSessionId, newSessionToken } from "../shared/ids.js";
import { AgentRuntime, createAnthropicClient } from "../agent/runtime.js";
import { AgentQueue } from "../agent/queue.js";
import { buildSystemPrompt } from "../agent/system-prompt.js";
import { createToolExecutor, TOOL_DEFINITIONS } from "../agent/tools.js";
import { looksLikePlaceholderApiKey } from "../shared/api-key.js";

export interface BootstrapOptions {
  workspace: string;
  artifact: string;
  port: number;
  model?: string;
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

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const apiKeyIsPlaceholder = apiKey ? looksLikePlaceholderApiKey(apiKey) : false;
  let agent: AgentService | undefined;
  if (apiKey && !apiKeyIsPlaceholder) {
    const sdk = new Anthropic({ apiKey });
    const toolExecutor = createToolExecutor({
      workspace: opts.workspace,
      artifact: opts.artifact,
      onArtifactUpdated: async (content) => {
        await session.appendAndBroadcast({ type: "artifact_updated", content });
      },
    });
    const runtime = new AgentRuntime({
      client: createAnthropicClient(sdk),
      model: opts.model,
      tools: TOOL_DEFINITIONS,
      toolExecutor,
    });
    const queue = new AgentQueue(session, runtime);
    agent = {
      queue,
      systemPrompt: buildSystemPrompt({
        workspace: opts.workspace,
        artifact: opts.artifact,
      }),
    };
  }

  const httpServer = await startHttpServer(opts);
  const wsGateway = new WSGateway({ httpServer, session, agent });

  const localUrl = `http://localhost:${opts.port}/?token=${encodeURIComponent(token)}`;
  console.log("");
  console.log("openhuddle session started");
  console.log(`  Session ID: ${sessionId}     (use with \`openhuddle resume\` once M6 lands)`);
  console.log(`  Workspace:  ${opts.workspace}`);
  console.log(`  Artifact:   ${opts.artifact}`);
  console.log(`  Local URL:  ${localUrl}`);
  console.log(`  Share URL:  (auto-tunnel not yet implemented — M4)`);
  if (agent) {
    console.log(`  Agent:      enabled (${opts.model ?? "claude-sonnet-4-6"})`);
  } else if (apiKeyIsPlaceholder) {
    console.log(`  Agent:      DISABLED — ANTHROPIC_API_KEY looks like a placeholder. Run \`openhuddle doctor\` for details.`);
  } else {
    console.log(`  Agent:      DISABLED — set ANTHROPIC_API_KEY to enable @claude`);
  }
  console.log("");
  console.log("Press Ctrl+C to stop.");

  await new Promise<void>((resolve) => {
    let shuttingDown = false;
    const shutdown = async (): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log("\nshutting down...");
      await wsGateway.drain({ forceClose: true });
      await new Promise<void>((closed) => httpServer.close(() => closed()));
      if (agent) {
        await agent.queue.drain();
      }
      await session.drain();
      try {
        await log.close();
      } catch (e) {
        console.error("error closing event log:", e);
        process.exitCode = 1;
      }
      resolve();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
