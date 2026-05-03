// Catches the values shipped in `.env.example` (e.g., PASTE_YOUR_REAL_KEY_HERE…)
// and obvious stand-ins. Real keys from console.anthropic.com are well over 40
// chars, so the length floor catches truncated pastes that bypass the regex.
const PLACEHOLDER_PATTERN = /replace[-_]?me|paste|your[-_]?key|sk-ant-?$/i;

export function looksLikePlaceholderApiKey(apiKey: string): boolean {
  return PLACEHOLDER_PATTERN.test(apiKey) || apiKey.length < 40;
}
