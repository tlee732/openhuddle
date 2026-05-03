// Wraps the Anthropic SDK with a streaming async-iterable interface and runs
// the multi-round tool-use loop. Injected SDK client lets tests pass a fake
// without hitting the real API.
//
// Multi-round flow per task:
//   stream → yield text deltas as they arrive, collect tool_use blocks
//   if no tool_use after stream end: yield round_complete + complete; done
//   else: yield round_complete (with tool_use blocks)
//         for each tool_use: invoke executor, yield tool_result
//         append assistant + user(tool_results) to messages
//         loop
//
// The queue persists round_complete and tool_result events; the conversation
// history reducer (messageHistory.ts) folds them back into structured turns
// for the next call. The terminal `complete` chunk signals the task is fully
// done — no more SDK round-trips coming.

import type Anthropic from "@anthropic-ai/sdk";
import type { AnthropicMessage } from "./messageHistory.js";
import type {
  ContentBlock,
  ContentBlockToolResult,
  ContentBlockToolUse,
} from "../protocol/events.js";
import { flattenAssistantText } from "./contentBlocks.js";
import type { ToolDefinition, ToolExecutor } from "./tools.js";

export type AgentChunkResult =
  | { kind: "delta"; delta: string }
  | { kind: "round_complete"; content: string; content_blocks: ContentBlock[] }
  | {
      kind: "tool_result";
      tool_use_id: string;
      tool_name: string;
      is_error: boolean;
      content: string;
    }
  | { kind: "complete" }
  | { kind: "error"; error: string };

export interface AgentRespondInput {
  system: string;
  messages: AnthropicMessage[];
  abortSignal?: AbortSignal;
}

// One yielded chunk from the SDK adapter. Kept as a flat optional-field shape
// (rather than a tagged union) so existing test fakes that yield {delta} or
// {finished:true} keep working without modification.
//
// `delta` is a partial-text fragment within the *current* text block. `text_block_end`
// signals "this text block is done"; the runtime cuts a content_blocks boundary
// there so subsequent text doesn't smash into the same block. `tool_use` is a
// complete (parsed) tool_use block emitted at content_block_stop. The runtime
// treats text_block_end and tool_use as ordered boundaries.
export interface AgentClientChunk {
  delta?: string;
  text_block_end?: true;
  tool_use?: { id: string; name: string; input: Record<string, unknown> };
  finished?: boolean;
}

// Minimal client interface — covers what we use, lets tests mock without
// bringing in the full SDK.
export interface AgentClient {
  streamMessage(input: {
    system: string;
    messages: AnthropicMessage[];
    model: string;
    maxTokens: number;
    tools?: ToolDefinition[];
    abortSignal?: AbortSignal;
  }): AsyncIterable<AgentClientChunk>;
}

export interface AgentRuntimeOptions {
  client: AgentClient | null;
  model?: string;
  maxTokens?: number;
  tools?: ToolDefinition[];
  toolExecutor?: ToolExecutor;
  // Safety cap on the tool-use loop. Without it, a model that keeps requesting
  // tools would chew through budget. Hitting the cap surfaces as an error
  // chunk; the queue treats it as agent_task_failed.
  maxToolIterations?: number;
}

const DEFAULT_MAX_TOOL_ITERATIONS = 10;

export class AgentRuntime {
  private client: AgentClient | null;
  private model: string;
  private maxTokens: number;
  private tools: ToolDefinition[];
  private toolExecutor: ToolExecutor | undefined;
  private maxToolIterations: number;

  constructor(opts: AgentRuntimeOptions) {
    this.client = opts.client;
    this.model = opts.model ?? "claude-sonnet-4-6";
    this.maxTokens = opts.maxTokens ?? 4096;
    this.tools = opts.tools ?? [];
    this.toolExecutor = opts.toolExecutor;
    this.maxToolIterations = opts.maxToolIterations ?? DEFAULT_MAX_TOOL_ITERATIONS;
  }

  isEnabled(): boolean {
    return this.client !== null;
  }

  async *respond(input: AgentRespondInput): AsyncIterable<AgentChunkResult> {
    if (!this.client) {
      yield { kind: "error", error: "agent_disabled" };
      return;
    }

    // Local mutable conversation: starts as the caller's messages, grows by
    // assistant + user(tool_result) turns as the loop iterates. We never
    // mutate the caller's array.
    const messages: AnthropicMessage[] = [...input.messages];
    let iteration = 0;

    while (true) {
      if (input.abortSignal?.aborted) return;

      if (iteration >= this.maxToolIterations) {
        yield {
          kind: "error",
          error: `tool_iteration_limit_exceeded (${this.maxToolIterations})`,
        };
        return;
      }
      iteration++;

      // Stream one round: yield text deltas live (so the human UI gets them as
      // they arrive), build content_blocks in receive order so interleaved
      // text/tool_use boundaries are preserved.
      const content_blocks: ContentBlock[] = [];
      let currentText = "";
      const flushText = (): void => {
        if (currentText.length > 0) {
          content_blocks.push({ type: "text", text: currentText });
          currentText = "";
        }
      };
      let streamErrored: string | null = null;
      let streamAborted = false;

      try {
        const stream = this.client.streamMessage({
          system: input.system,
          messages,
          model: this.model,
          maxTokens: this.maxTokens,
          ...(this.tools.length > 0 ? { tools: this.tools } : {}),
          abortSignal: input.abortSignal,
        });
        for await (const chunk of stream) {
          if (input.abortSignal?.aborted) {
            streamAborted = true;
            break;
          }
          if (chunk.delta !== undefined) {
            currentText += chunk.delta;
            yield { kind: "delta", delta: chunk.delta };
          }
          if (chunk.text_block_end) {
            flushText();
          }
          if (chunk.tool_use) {
            // A tool_use block always starts after the previous text block ends
            // (per the SDK's content-block sequencing), but flush defensively
            // in case the adapter doesn't emit text_block_end.
            flushText();
            content_blocks.push({
              type: "tool_use",
              id: chunk.tool_use.id,
              name: chunk.tool_use.name,
              input: chunk.tool_use.input,
            });
          }
        }
        flushText();
        // Recheck abort after the stream end: a stream that short-circuited on
        // abort would otherwise be reported as a successful round.
        if (input.abortSignal?.aborted) streamAborted = true;
      } catch (e) {
        if (input.abortSignal?.aborted || (e as Error).name === "AbortError") {
          streamAborted = true;
        } else {
          streamErrored = (e as Error).message;
        }
      }

      if (streamAborted) return;
      if (streamErrored !== null) {
        yield { kind: "error", error: streamErrored };
        return;
      }

      const toolUses = content_blocks.filter(
        (b): b is ContentBlockToolUse => b.type === "tool_use",
      );

      // Always emit round_complete — even an empty round (no text, no tools)
      // — so the queue can persist a turn and the conversation history
      // reflects what the model produced. An empty round usually indicates
      // the model produced nothing meaningful; the loop terminates below.
      yield {
        kind: "round_complete",
        content: flattenAssistantText(content_blocks),
        content_blocks,
      };

      if (toolUses.length === 0) {
        yield { kind: "complete" };
        return;
      }

      if (!this.toolExecutor) {
        // Tools were requested but no executor is wired. Surface as a task
        // failure rather than feeding Claude an is_error tool_result loop —
        // this is a configuration bug, not a recoverable tool-side error.
        yield { kind: "error", error: "no_tool_executor" };
        return;
      }
      const executor = this.toolExecutor;

      // Wrap each call in try/catch so a throwing handler surfaces as an
      // is_error tool_result tied to the specific tool, instead of escaping
      // the generator and losing attribution.
      const safeExec = async (
        tool_name: string,
        toolInput: Record<string, unknown>,
        signal?: AbortSignal,
      ): Promise<{ is_error: boolean; content: string }> => {
        try {
          return await executor({ tool_name, input: toolInput, abortSignal: signal });
        } catch (e) {
          return {
            is_error: true,
            content: `${tool_name} threw: ${(e as Error).message ?? String(e)}`,
          };
        }
      };

      if (!this.toolExecutor) {
        // Tools were requested but no executor is wired. Surface as a task
        // failure rather than silently dropping the calls — the queue treats
        // this as agent_task_failed so the human sees something is misconfig'd.
        yield { kind: "error", error: "no_tool_executor" };
        return;
      }

      // Execute serially. Parallel execution would interleave artifact writes
      // and broadcast ordering in confusing ways for the human audience.
      const toolResults: ContentBlockToolResult[] = [];
      for (const tu of toolUses) {
        if (input.abortSignal?.aborted) return;
        const result = await safeExec(tu.name, tu.input, input.abortSignal);
        if (input.abortSignal?.aborted) return;
        yield {
          kind: "tool_result",
          tool_use_id: tu.id,
          tool_name: tu.name,
          is_error: result.is_error,
          content: result.content,
        };
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: result.content,
          ...(result.is_error ? { is_error: true } : {}),
        });
      }

      // Append assistant + user(tool_results) for the next round. tool_results
      // come first in the user turn (convention; the API matches by id).
      messages.push({ role: "assistant", content: content_blocks });
      messages.push({ role: "user", content: toolResults });
    }
  }
}

// Real SDK adapter — converts Anthropic's streaming API to our AgentClient shape.
// AnthropicMessage is a structural subset of the SDK's MessageParam (content is
// `string | Array<ContentBlockParam>` on both sides), so the messages pass
// through with no cast.
export function createAnthropicClient(sdk: Anthropic): AgentClient {
  return {
    async *streamMessage(input) {
      const stream = sdk.messages.stream(
        {
          model: input.model,
          max_tokens: input.maxTokens,
          system: input.system,
          messages: input.messages,
          ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
        },
        { signal: input.abortSignal },
      );
      // tool_use input arrives as a series of input_json_delta events; we
      // accumulate per-block and emit one tool_use chunk when the block ends.
      // text blocks track their index so content_block_stop can emit a
      // boundary marker, preserving block ordering when text and tool_use
      // interleave within one round.
      const toolUseBuilders = new Map<number, { id: string; name: string; jsonBuf: string }>();
      const textBlockIndices = new Set<number>();
      for await (const event of stream) {
        if (event.type === "content_block_start") {
          if (event.content_block.type === "tool_use") {
            toolUseBuilders.set(event.index, {
              id: event.content_block.id,
              name: event.content_block.name,
              jsonBuf: "",
            });
          } else if (event.content_block.type === "text") {
            textBlockIndices.add(event.index);
          }
        } else if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta") {
            yield { delta: event.delta.text };
          } else if (event.delta.type === "input_json_delta") {
            const builder = toolUseBuilders.get(event.index);
            if (builder) builder.jsonBuf += event.delta.partial_json;
          }
        } else if (event.type === "content_block_stop") {
          if (textBlockIndices.has(event.index)) {
            yield { text_block_end: true };
            textBlockIndices.delete(event.index);
          }
          const builder = toolUseBuilders.get(event.index);
          if (builder) {
            // Empty input is valid for tools that take no parameters. A parse
            // failure (model emitted malformed JSON) yields a tool_use with
            // empty input — the runtime's executor will see {} and either
            // proceed or return is_error, but the assistant turn at least
            // gets persisted with the call attempt for human auditing.
            let parsed: Record<string, unknown> = {};
            if (builder.jsonBuf.length > 0) {
              try {
                parsed = JSON.parse(builder.jsonBuf);
              } catch {
                parsed = { __parse_error: true, __raw: builder.jsonBuf };
              }
            }
            yield {
              tool_use: {
                id: builder.id,
                name: builder.name,
                input: parsed,
              },
            };
            toolUseBuilders.delete(event.index);
          }
        }
      }
      yield { finished: true };
    },
  };
}
