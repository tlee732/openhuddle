// Catches the values shipped in `.env.example` (e.g., PASTE_YOUR_REAL_KEY_HERE…)
// and obvious stand-ins. Real keys from console.anthropic.com are well over 40
// chars, so the length floor catches truncated pastes that bypass the regex.
const PLACEHOLDER_PATTERN = /replace[-_]?me|paste|your[-_]?key|sk-ant-?$/i;

export function looksLikePlaceholderApiKey(apiKey: string): boolean {
  return PLACEHOLDER_PATTERN.test(apiKey) || apiKey.length < 40;
}

export async function doctorCommand(_args: string[]): Promise<number> {
  console.log("openhuddle doctor");
  console.log("");

  const checks: { name: string; ok: boolean; detail: string }[] = [];

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "Node version",
    ok: nodeMajor >= 20,
    detail: `${process.versions.node}${nodeMajor >= 20 ? "" : " (need >= 20)"}`,
  });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const isPlaceholder = apiKey ? looksLikePlaceholderApiKey(apiKey) : false;
  checks.push({
    name: "ANTHROPIC_API_KEY",
    ok: Boolean(apiKey) && !isPlaceholder,
    detail: !apiKey
      ? "not set — @claude will be disabled. Drop it in `.env` next to package.json, or `export` it in your shell."
      : isPlaceholder
      ? `looks like a placeholder (${apiKey.slice(0, 8)}…${apiKey.slice(-4)}, ${apiKey.length} chars) — paste your real key from console.anthropic.com/settings/keys`
      : `set (${apiKey.slice(0, 8)}…${apiKey.slice(-4)}, ${apiKey.length} chars)`,
  });

  // M4 will add: cloudflared
  // M7 will add: more checks (port available, web/dist present)

  for (const check of checks) {
    const status = check.ok ? "ok" : "warn";
    console.log(`  [${status}] ${check.name}: ${check.detail}`);
  }

  const allOk = checks.every((c) => c.ok);
  console.log("");
  console.log(allOk ? "All checks passed." : "Some checks reported warnings — see above.");
  return allOk ? 0 : 0; // doctor doesn't fail; warnings are advisory
}
