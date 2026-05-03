// Wraps the Anthropic SDK with a streaming async-iterable interface.
// Injected SDK client lets tests pass a fake without hitting the real API.

import type Anthropic from "@anthropic-ai/sdk";
import type { AnthropicMessage } from "./messageHistory.js";

export type AgentChunkResult =
  | { kind: "delta"; delta: string }
  | { kind: "complete"; content: string }
  | { kind: "error"; error: string };

export interface AgentRespondInput {
  system: string;
  messages: AnthropicMessage[];
  abortSignal?: AbortSignal;
}

// Minimal client interface — covers what we use, lets tests mock without bringing in the full SDK.
export interface AgentClient {
  streamMessage(input: {
    system: string;
    messages: AnthropicMessage[];
    model: string;
    maxTokens: number;
    abortSignal?: AbortSignal;
  }): AsyncIterable<{ delta?: string; finished?: boolean }>;
}

export interface AgentRuntimeOptions {
  client: AgentClient | null;
  model?: string;
  maxTokens?: number;
}

export class AgentRuntime {
  private client: AgentClient | null;
  private model: string;
  private maxTokens: number;

  constructor(opts: AgentRuntimeOptions) {
    this.client = opts.client;
    this.model = opts.model ?? "claude-sonnet-4-6";
    this.maxTokens = opts.maxTokens ?? 4096;
  }

  isEnabled(): boolean {
    return this.client !== null;
  }

  async *respond(input: AgentRespondInput): AsyncIterable<AgentChunkResult> {
    if (!this.client) {
      yield { kind: "error", error: "agent_disabled" };
      return;
    }
    let accumulated = "";
    try {
      const stream = this.client.streamMessage({
        system: input.system,
        messages: input.messages,
        model: this.model,
        maxTokens: this.maxTokens,
        abortSignal: input.abortSignal,
      });
      for await (const chunk of stream) {
        if (chunk.delta !== undefined) {
          accumulated += chunk.delta;
          yield { kind: "delta", delta: chunk.delta };
        }
        if (input.abortSignal?.aborted) return;
      }
      // Check abort once more before claiming completion: a stream that ended
      // because the source short-circuited on abort would otherwise be reported
      // as a successful completion, masking the cancellation.
      if (input.abortSignal?.aborted) return;
      yield { kind: "complete", content: accumulated };
    } catch (e) {
      // Abort exits silently — caller distinguishes via abortSignal.aborted.
      if (input.abortSignal?.aborted || (e as Error).name === "AbortError") return;
      yield { kind: "error", error: (e as Error).message };
    }
  }
}

// Real SDK adapter — converts Anthropic's streaming API to our AgentClient shape.
export function createAnthropicClient(sdk: Anthropic, defaultModel?: string): AgentClient {
  void defaultModel;
  return {
    async *streamMessage(input) {
      const stream = sdk.messages.stream(
        {
          model: input.model,
          max_tokens: input.maxTokens,
          system: input.system,
          messages: input.messages,
        },
        { signal: input.abortSignal },
      );
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          yield { delta: event.delta.text };
        }
      }
      yield { finished: true };
    },
  };
}
