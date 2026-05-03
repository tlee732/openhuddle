import { useEffect, useRef } from "react";
import type { PersistentEvent } from "../types";
import { MessageItem } from "./MessageItem";
import { StreamingAgentMessage } from "./StreamingAgentMessage";
import { countRenderableInTranscript } from "../lib/renderableEvents";
import type { AgentTaskUiState } from "../hooks/sessionReducer";

interface Props {
  events: PersistentEvent[];
  agentTasks: Record<string, AgentTaskUiState>;
  onCancelAgentTask: (task_id: string) => void;
}

export function MessageList({ events, agentTasks, onCancelAgentTask }: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Pin to bottom only on changes that are visible in the transcript. Background
  // events (artifact_updated) grow events.length but don't render here — keying
  // scroll on the raw count would yank the page down on every artifact tweak.
  const renderableCount = countRenderableInTranscript(events);
  const tasksFingerprint = Object.entries(agentTasks)
    .map(([id, t]) => `${id}:${t.partial.length}`)
    .join("|");
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [renderableCount, tasksFingerprint]);

  const inProgress = Object.entries(agentTasks).sort(
    ([, a], [, b]) => a.triggered_by_seq - b.triggered_by_seq,
  );

  return (
    <div className="message-list" ref={ref}>
      {events.map((e) => (
        <MessageItem key={e.seq} event={e} />
      ))}
      {inProgress.map(([task_id, task]) => (
        <StreamingAgentMessage
          key={task_id}
          task_id={task_id}
          task={task}
          onCancel={onCancelAgentTask}
        />
      ))}
    </div>
  );
}
