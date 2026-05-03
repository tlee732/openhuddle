#!/usr/bin/env node
import { loadEnvFile } from "../shared/env.js";
// Load .env from cwd BEFORE any subcommand reads process.env. Real env vars
// (set in the shell) win over file values; missing file is a no-op.
loadEnvFile();

import { startCommand } from "./start.js";
import { resumeCommand } from "./resume.js";
import { doctorCommand } from "./doctor.js";

const HELP = `openhuddle — multi-human collaboration mode for Claude

Usage:
  openhuddle start [--workspace <dir>] [--artifact <path>] [--port <n>]
  openhuddle resume <session-id>
  openhuddle doctor
  openhuddle --help

Commands:
  start     Start a new openhuddle session
  resume    Resume an existing session by id (M6)
  doctor    Diagnose the local environment (M7)

Run \`openhuddle <command> --help\` for command-specific help.
`;

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === "--help" || command === "-h") {
    console.log(HELP);
    return 0;
  }

  switch (command) {
    case "start":
      return startCommand(args.slice(1));
    case "resume":
      return resumeCommand(args.slice(1));
    case "doctor":
      return doctorCommand(args.slice(1));
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(HELP);
      return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error("openhuddle failed:", err);
    process.exit(1);
  },
);
