// Project convention for tested web components: explicit `import React`.
// `tsx` (the test runner) transforms JSX with the classic runtime regardless
// of tsconfig's `jsx: "react-jsx"` setting, so JSX expressions emit
// `React.createElement(...)` and need React in scope. Vite's automatic
// runtime in dev/build silently ignores this import. Any new component file
// that gets rendered by a node:test harness must add this import — see
// tests/web-message-item.test.tsx for the rendering pattern.
import React from "react";
import type { ContentBlock, PersistentEvent } from "../types";
import { formatToolUse, previewToolResult } from "../lib/toolDisplay";

void React;

interface Props {
  event: PersistentEvent;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

// Renders an agent message bubble whose content is either a flat string
// (legacy / chat-only path) or structured ContentBlocks (M3+, with tool_use
// inline). Text and tool_use blocks render in their original SDK order.
function AgentMessageBody({ event }: { event: Extract<PersistentEvent, { type: "agent_message_complete" }> }): JSX.Element {
  if (!event.content_blocks || event.content_blocks.length === 0) {
    return <span className="content">{event.content}</span>;
  }
  return (
    <span className="content">
      {event.content_blocks.map((block, i) => {
        switch (block.type) {
          case "text":
            return (
              <span key={i} className="text-block">
                {block.text}
              </span>
            );
          case "tool_use": {
            const display = formatToolUse(block);
            return (
              <span key={i} className="tool-use-chip" title={`tool_use_id: ${block.id}`}>
                <span className="tool-name">{display.tool}</span>
                {display.arg && <span className="tool-arg">{display.arg}</span>}
              </span>
            );
          }
          case "tool_result": {
            // Per the API contract, tool_result blocks live in user turns,
            // never in assistant turns. If one shows up here, the producer
            // is malformed — log it so we notice instead of silently dropping.
            console.warn(
              "MessageItem: unexpected tool_result block in assistant turn",
              block.tool_use_id,
            );
            return null;
          }
          default: {
            // Exhaustiveness guard: adding a new ContentBlock variant without
            // a case above will fail this assignment at compile time.
            const _exhaustive: never = block;
            void _exhaustive;
            return null;
          }
        }
      })}
    </span>
  );
}

// Renders a tool result as its own indented sub-row beneath the parent agent
// message. Uses native <details> for collapse/expand so there's no JS state.
function ToolResultBody({ event }: { event: Extract<PersistentEvent, { type: "agent_tool_result" }> }): JSX.Element {
  const preview = previewToolResult(event.content);
  const className = `tool-result ${event.is_error ? "error" : "ok"}`;
  if (!preview.hasMore && preview.totalLines <= 2) {
    // Short result — render inline, no expand affordance.
    return (
      <div className={className}>
        <span className="arrow">↳</span>
        <span className="tool-name">{event.tool_name}</span>
        <span className="tool-result-body">{preview.preview}</span>
      </div>
    );
  }
  return (
    <details className={className}>
      <summary>
        <span className="arrow">↳</span>
        <span className="tool-name">{event.tool_name}</span>
        <span className="tool-result-preview">{preview.preview}</span>
        <span className="tool-result-meta">{preview.totalLines} lines</span>
      </summary>
      <pre className="tool-result-full">{event.content}</pre>
    </details>
  );
}

export function MessageItem({ event }: Props): JSX.Element | null {
  switch (event.type) {
    case "human_message":
      return (
        <div className="message human">
          <span className="time">{formatTime(event.ts)}</span>
          <span className="nickname">{event.nickname}</span>
          <span className="content">{event.content}</span>
        </div>
      );
    case "agent_message_complete":
      return (
        <div className="message agent">
          <span className="time">{formatTime(event.ts)}</span>
          <span className="nickname agent-name">claude</span>
          <AgentMessageBody event={event} />
        </div>
      );
    case "agent_tool_result":
      return <ToolResultBody event={event} />;
    case "agent_task_failed":
      // Compact continuation line under the prior agent bubble — visually
      // attaches to whatever round just completed (or queued, if no round
      // ever fired).
      return (
        <div className="message continuation error">
          <span className="arrow">↳</span>
          <span>failed: {event.error}</span>
        </div>
      );
    case "agent_task_cancelled":
      if (event.partial_content) {
        return (
          <div className="message agent cancelled">
            <span className="time">{formatTime(event.ts)}</span>
            <span className="nickname agent-name">claude</span>
            <span className="content">
              {event.partial_content}
              <span className="cancelled-tag"> (cancelled by {event.cancelled_by_nickname})</span>
            </span>
          </div>
        );
      }
      return (
        <div className="message continuation cancelled">
          <span className="arrow">↳</span>
          <span>cancelled by {event.cancelled_by_nickname}</span>
        </div>
      );
    case "participant_joined":
      return <div className="message system">— {event.nickname} joined —</div>;
    case "participant_left":
      return <div className="message system">— {event.nickname} left —</div>;
    case "session_created":
      return <div className="message system">— session started —</div>;
    case "agent_task_queued":
    case "agent_task_started":
      // Status surfaces via StreamingAgentMessage at the bottom, not the transcript.
      return null;
    case "artifact_updated":
      // Renders to the artifact panel (right rail), not the transcript.
      return null;
  }
}
