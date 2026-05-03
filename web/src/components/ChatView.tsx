import type { Participant, PersistentEvent } from "../types";
import { ConnectionStatus } from "./ConnectionStatus";
import { MessageList } from "./MessageList";
import { MessageComposer } from "./MessageComposer";

interface Props {
  events: PersistentEvent[];
  participants: Participant[];
  composerError: string | null;
  status: string;
  myNickname: string | null;
  onSendMessage: (content: string) => void;
}

export function ChatView({
  events,
  participants,
  composerError,
  status,
  myNickname,
  onSendMessage,
}: Props): JSX.Element {
  return (
    <div className="chat-view">
      <header>
        <div className="header-left">
          <h1>openhuddle</h1>
          {myNickname && <span className="me">you: {myNickname}</span>}
        </div>
        <div className="header-right">
          <span className="participant-count">{participants.length} online</span>
          <ConnectionStatus status={status} />
        </div>
      </header>
      <MessageList events={events} />
      <MessageComposer onSend={onSendMessage} error={composerError} />
    </div>
  );
}
