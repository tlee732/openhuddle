// Helpers for the assistant-side content_blocks contract.
//
// `agent_message_complete` carries both `content` (string) and an optional
// `content_blocks` (structured). Per the protocol comment in events.ts, the
// string field is the "text-only flatten" of the structured form. Centralizing
// the flatten here keeps producer (runtime) and consumers (history reducer,
// tests) using the same convention — otherwise a divergent flatten silently
// produces an assistant turn whose text/structure don't match.

import type { ContentBlock } from "../protocol/events.js";

// Sentinel string fed to Claude for tool_use blocks that never executed (task
// cancelled mid-call). The exact wording matters: this is the API context
// Claude reads on the next turn, so it must clearly signal cancellation rather
// than masquerade as an empty success result.
export const CANCELLED_TOOL_RESULT_SENTINEL = "(cancelled before tool executed)";

// Concatenate all text blocks. Tool blocks contribute nothing — they are
// represented only in the structured form. Two blank lines between text blocks
// matches the user-side flatten in messageHistory so both sides read alike.
export function flattenAssistantText(blocks: ContentBlock[]): string {
  return blocks
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("\n\n");
}
