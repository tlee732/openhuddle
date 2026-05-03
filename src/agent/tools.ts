// Tool plumbing types. Concrete handlers (Read/Glob/Grep/Edit/Write) and
// PreToolUse hooks land in Phase C; Phase B uses these types to wire the
// runtime's tool-use loop without committing to specific tools yet.

// Anthropic tool definition shape. Matches the SDK's `tools` parameter exactly
// so we can pass through unchanged. Kept in a dedicated module so Phase C's
// concrete tools and tests can import it without pulling in runtime internals.
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolExecutorInput {
  tool_name: string;
  input: Record<string, unknown>;
  abortSignal?: AbortSignal;
}

export interface ToolExecutorResult {
  // Mirrors Anthropic's tool_result block shape. `is_error: true` means the
  // tool ran but returned a failure (e.g., file not found, denied by hook);
  // Claude sees the failure and can decide to try something else.
  is_error: boolean;
  content: string;
}

// A function that executes a single tool call. Phase C wires real handlers;
// the runtime is agnostic to what tools exist.
export type ToolExecutor = (input: ToolExecutorInput) => Promise<ToolExecutorResult>;
