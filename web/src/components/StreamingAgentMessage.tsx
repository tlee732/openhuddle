import type { AgentTaskUiState } from "../hooks/sessionReducer";

interface Props {
  task_id: string;
  task: AgentTaskUiState;
  onCancel: (task_id: string) => void;
}

export function StreamingAgentMessage({ task_id, task, onCancel }: Props): JSX.Element {
  const label = task.status === "queued"
    ? `claude — queued (responding to ${task.triggered_by_nickname})`
    : `claude — responding to ${task.triggered_by_nickname}`;
  return (
    <div className={`message agent streaming ${task.status}`}>
      <span className="nickname agent-name">{label}</span>
      <span className="content">
        {task.partial}
        {task.status === "running" && <span className="cursor">▍</span>}
      </span>
      <button className="cancel-task" onClick={() => onCancel(task_id)} title="Cancel this task">
        ×
      </button>
    </div>
  );
}
