import { useEffect, useRef } from "react";
import type { PersistentEvent } from "../types";
import { MessageItem } from "./MessageItem";

interface Props {
  events: PersistentEvent[];
}

export function MessageList({ events }: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Pin to bottom on new events. Effect runs after render so the new node exists.
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  return (
    <div className="message-list" ref={ref}>
      {events.map((e) => (
        <MessageItem key={e.seq} event={e} />
      ))}
    </div>
  );
}
