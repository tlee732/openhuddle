import { useEffect, useRef } from "react";
import type { PersistentEvent } from "../types";
import { MessageItem } from "./MessageItem";
import { StreamingAgentMessage } from "./StreamingAgentMessage";
import type { AgentTaskUiState } from "../hooks/sessionReducer";

interface Props {
  events: PersistentEvent[];
  agentTasks: Record<string, AgentTaskUiState>;
  onCancelAgentTask: (task_id: string) => void;
}

export function MessageList({ events, agentTasks, onCancelAgentTask }: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Pin to bottom on new events or while a task streams.
  const tasksFingerprint = Object.entries(agentTasks)
    .map(([id, t]) => `${id}:${t.partial.length}`)
    .join("|");
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length, tasksFingerprint]);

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
