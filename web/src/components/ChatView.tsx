import type { Participant, PersistentEvent } from "../types";
import { ConnectionStatus } from "./ConnectionStatus";
import { MessageList } from "./MessageList";
import { MessageComposer } from "./MessageComposer";
import { TypingIndicator } from "./TypingIndicator";
import { RightRail } from "./RightRail";
import type { AgentTaskUiState } from "../hooks/sessionReducer";

interface Props {
  events: PersistentEvent[];
  participants: Participant[];
  composerError: string | null;
  agentError: string | null;
  status: string;
  myNickname: string | null;
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
  agentTasks: Record<string, AgentTaskUiState>;
  artifactContent: string | null;
  artifactUpdatedAt: number | null;
  artifactSeq: number | null;
  onSendMessage: (content: string) => void;
  onTyping: (started: boolean) => void;
  onCancelAgentTask: (task_id: string) => void;
  onClearAgentError: () => void;
}

function describeAgentError(reason: string): string {
  switch (reason) {
    case "agent_rate_limited": return "Too many @claude requests in the last minute. Try again shortly.";
    case "agent_disabled": return "Claude is disabled on this host (no ANTHROPIC_API_KEY).";
    default: return `Agent error: ${reason}`;
  }
}

export function ChatView({
  events,
  participants,
  composerError,
  agentError,
  status,
  myNickname,
  myConnectionId,
  typingByConnId,
  agentTasks,
  artifactContent,
  artifactUpdatedAt,
  artifactSeq,
  onSendMessage,
  onTyping,
  onCancelAgentTask,
  onClearAgentError,
}: Props): JSX.Element {
  const typingNicknames = Object.values(typingByConnId);
  return (
    <div className="chat-view">
      <header>
        <div className="header-left">
          <h1>openhuddle</h1>
          {myNickname && <span className="me">you: {myNickname}</span>}
        </div>
        <ConnectionStatus status={status} />
      </header>
      {agentError && (
        <div className="banner error">
          <span>{describeAgentError(agentError)}</span>
          <button onClick={onClearAgentError} aria-label="dismiss">×</button>
        </div>
      )}
      <div className="chat-body">
        <main className="chat-main">
          <MessageList
            events={events}
            agentTasks={agentTasks}
            onCancelAgentTask={onCancelAgentTask}
          />
          <TypingIndicator nicknames={typingNicknames} />
          <MessageComposer onSend={onSendMessage} onTyping={onTyping} error={composerError} />
        </main>
        <RightRail
          participants={participants}
          myConnectionId={myConnectionId}
          typingByConnId={typingByConnId}
          artifactContent={artifactContent}
          artifactUpdatedAt={artifactUpdatedAt}
          artifactSeq={artifactSeq}
        />
      </div>
    </div>
  );
}
