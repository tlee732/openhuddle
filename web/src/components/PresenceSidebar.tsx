import type { Participant } from "../types";

interface Props {
  participants: Participant[];
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
}

export function PresenceSidebar({ participants, myConnectionId, typingByConnId }: Props): JSX.Element {
  // Lives inside RightRail's tab body now (M3.5a). The outer <aside> is gone;
  // the rail provides the chrome. Keep the .presence class so per-item styles
  // still apply.
  return (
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
  );
}
