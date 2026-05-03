import type { PersistentEvent } from "../types";

interface Props {
  event: PersistentEvent;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function MessageItem({ event }: Props): JSX.Element {
  switch (event.type) {
    case "human_message":
      return (
        <div className="message human">
          <span className="time">{formatTime(event.ts)}</span>
          <span className="nickname">{event.nickname}</span>
          <span className="content">{event.content}</span>
        </div>
      );
    case "participant_joined":
      return <div className="message system">— {event.nickname} joined —</div>;
    case "participant_left":
      return <div className="message system">— {event.nickname} left —</div>;
    case "session_created":
      return <div className="message system">— session started —</div>;
  }
}
