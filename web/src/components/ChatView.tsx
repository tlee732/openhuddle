// React import — see MessageItem.tsx for the project convention.
import React, { useEffect, useState } from "react";
import type { Participant, PersistentEvent } from "../types";
import { ConnectionStatus } from "./ConnectionStatus";
import { MessageList } from "./MessageList";
import { MessageComposer } from "./MessageComposer";
import { TypingIndicator } from "./TypingIndicator";
import { PresenceSidebar } from "./PresenceSidebar";
import { ArtifactPanel } from "./ArtifactPanel";
import { CollapsedEdge } from "./CollapsedEdge";
import {
  ARTIFACT_DEFAULT_WIDTH,
  shouldShowUnreadBadge,
} from "../lib/unreadBadge";
import type { AgentTaskUiState } from "../hooks/sessionReducer";

void React;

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
  previousArtifactContent: string | null;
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
  previousArtifactContent,
  artifactUpdatedAt,
  artifactSeq,
  onSendMessage,
  onTyping,
  onCancelAgentTask,
  onClearAgentError,
}: Props): JSX.Element {
  const typingNicknames = Object.values(typingByConnId);

  // Panel visibility + artifact width are local UI state. localStorage
  // persistence is M3.6+ polish.
  const [showParticipants, setShowParticipants] = useState(true);
  const [showArtifact, setShowArtifact] = useState(true);
  const [artifactWidth, setArtifactWidth] = useState(ARTIFACT_DEFAULT_WIDTH);

  // Track the last artifactSeq the user has acknowledged (panel open). The
  // unread dot on the right edge strip fires when artifactSeq advances past
  // this. While the panel is open every new artifactSeq counts as immediately
  // acknowledged.
  const [seenSeq, setSeenSeq] = useState<number | null>(null);
  useEffect(() => {
    if (showArtifact && artifactSeq !== null) {
      setSeenSeq(artifactSeq);
    }
  }, [showArtifact, artifactSeq]);

  const hasUnreadArtifact = shouldShowUnreadBadge(showArtifact, artifactSeq, seenSeq);

  return (
    <div className="chat-view">
      <header>
        <div className="header-left">
          <h1>openhuddle</h1>
          {myNickname && <span className="me">you: {myNickname}</span>}
        </div>
        <div className="header-right">
          <ConnectionStatus status={status} />
        </div>
      </header>
      {agentError && (
        <div className="banner error">
          <span>{describeAgentError(agentError)}</span>
          <button onClick={onClearAgentError} aria-label="dismiss">×</button>
        </div>
      )}
      <div className="chat-body">
        {showParticipants ? (
          <PresenceSidebar
            participants={participants}
            myConnectionId={myConnectionId}
            typingByConnId={typingByConnId}
            onClose={() => setShowParticipants(false)}
          />
        ) : (
          <CollapsedEdge
            side="left"
            label="Show participants"
            onExpand={() => setShowParticipants(true)}
          />
        )}
        <main className="chat-main">
          <MessageList
            events={events}
            agentTasks={agentTasks}
            onCancelAgentTask={onCancelAgentTask}
          />
          <TypingIndicator nicknames={typingNicknames} />
          <MessageComposer onSend={onSendMessage} onTyping={onTyping} error={composerError} />
        </main>
        {showArtifact ? (
          <ArtifactPanel
            content={artifactContent}
            previousContent={previousArtifactContent}
            updatedAt={artifactUpdatedAt}
            width={artifactWidth}
            onClose={() => setShowArtifact(false)}
            onWidthChange={setArtifactWidth}
          />
        ) : (
          <CollapsedEdge
            side="right"
            label="Show artifact"
            hasUnread={hasUnreadArtifact}
            onExpand={() => setShowArtifact(true)}
          />
        )}
      </div>
    </div>
  );
}
