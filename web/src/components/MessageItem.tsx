import type { PersistentEvent } from "../types";

interface Props {
  event: PersistentEvent;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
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
          <span className="content">{event.content}</span>
        </div>
      );
    case "agent_task_failed":
      return <div className="message system error">— Claude failed: {event.error} —</div>;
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
      return <div className="message system">— Claude task cancelled by {event.cancelled_by_nickname} —</div>;
    case "participant_joined":
      return <div className="message system">— {event.nickname} joined —</div>;
    case "participant_left":
      return <div className="message system">— {event.nickname} left —</div>;
    case "session_created":
      return <div className="message system">— session started —</div>;
    case "agent_task_queued":
    case "agent_task_started":
      // Meta events surfaced via AgentTaskIndicator, not the transcript.
      return null;
    case "agent_tool_result":
    case "artifact_updated":
      // M3 server-side; UI rendering ("Claude read X", artifact panel) lands in M3.5.
      return null;
  }
}
