// Agent invocation detection. Pure, testable.
//
// Triggers on `@claude` or `/ask` at start of message or after whitespace,
// case-insensitive, with a word-boundary so `@clause` doesn't match.

const PATTERN = /(?:^|\s)(@claude|\/ask)\b/i;

export function detectAgentInvocation(content: string): boolean {
  return PATTERN.test(content);
}
