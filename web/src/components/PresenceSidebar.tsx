import type { Participant } from "../types";

interface Props {
  participants: Participant[];
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
}

export function PresenceSidebar({ participants, myConnectionId, typingByConnId }: Props): JSX.Element {
  return (
    <aside className="presence">
      <h2>Online · {participants.length}</h2>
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
    </aside>
  );
}
