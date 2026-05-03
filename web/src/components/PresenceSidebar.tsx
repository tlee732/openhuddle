// React import — see MessageItem.tsx for the project convention.
import React from "react";
import type { Participant } from "../types";

void React;

interface Props {
  participants: Participant[];
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
  onClose: () => void;
}

export function PresenceSidebar({
  participants,
  myConnectionId,
  typingByConnId,
  onClose,
}: Props): JSX.Element {
  return (
    <aside className="presence-panel">
      <header className="panel-header">
        <h2>Participants · {participants.length}</h2>
        <button
          className="panel-collapse"
          onClick={onClose}
          aria-label="Collapse participants"
          title="Collapse"
        >
          ‹
        </button>
      </header>
      <div className="presence">
        <ul>
          {participants.map((p) => {
            const isMe = p.connection_id === myConnectionId;
            const isTyping = !isMe && p.connection_id in typingByConnId;
            return (
              <li key={p.connection_id} className={isMe ? "me" : undefined}>
                <span className={`dot ${isTyping ? "typing" : ""}`} />
                <span className="nickname">{p.nickname}</span>
                {isMe && <span className="tag">you</span>}
                {isTyping && <span className="tag typing-tag">typing…</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
