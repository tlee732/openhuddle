import { resolve } from "node:path";
import { bootstrap } from "../server/bootstrap.js";

interface StartOptions {
  workspace: string;
  artifact: string;
  port: number;
}

const HELP = `Usage: openhuddle start [options]

Options:
  --workspace, -w <dir>   Directory Claude can read from (default: cwd)
  --artifact, -a <path>   Markdown file Claude will co-author (default: openhuddle-<timestamp>.md)
  --port, -p <n>          Local server port (default: 8473)
  --help, -h              Show this help
`;

function defaultArtifactName(): string {
  const ts = new Date().toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  return `openhuddle-${ts}.md`;
}

function parseArgs(args: string[]): StartOptions {
  let workspace = process.cwd();
  let artifact = defaultArtifactName();
  let port = 8473;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = (): string => {
      const v = args[++i];
      if (v === undefined) {
        console.error(`Missing value for ${a}`);
        process.exit(1);
      }
      return v;
    };
    if (a === "--workspace" || a === "-w") workspace = next();
    else if (a === "--artifact" || a === "-a") artifact = next();
    else if (a === "--port" || a === "-p") port = Number(next());
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}\n`);
      console.error(HELP);
      process.exit(1);
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid --port: ${port}`);
    process.exit(1);
  }

  return {
    workspace: resolve(workspace),
    artifact: resolve(workspace, artifact),
    port,
  };
}

export async function startCommand(args: string[]): Promise<number> {
  const opts = parseArgs(args);
  await bootstrap(opts);
  return 0;
}
