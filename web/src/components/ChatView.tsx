import type { Participant, PersistentEvent } from "../types";
import { ConnectionStatus } from "./ConnectionStatus";
import { MessageList } from "./MessageList";
import { MessageComposer } from "./MessageComposer";
import { TypingIndicator } from "./TypingIndicator";
import { PresenceSidebar } from "./PresenceSidebar";

interface Props {
  events: PersistentEvent[];
  participants: Participant[];
  composerError: string | null;
  status: string;
  myNickname: string | null;
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
  onSendMessage: (content: string) => void;
  onTyping: (started: boolean) => void;
}

export function ChatView({
  events,
  participants,
  composerError,
  status,
  myNickname,
  myConnectionId,
  typingByConnId,
  onSendMessage,
  onTyping,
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
      <div className="chat-body">
        <main className="chat-main">
          <MessageList events={events} />
          <TypingIndicator nicknames={typingNicknames} />
          <MessageComposer onSend={onSendMessage} onTyping={onTyping} error={composerError} />
        </main>
        <PresenceSidebar
          participants={participants}
          myConnectionId={myConnectionId}
          typingByConnId={typingByConnId}
        />
      </div>
    </div>
  );
}
