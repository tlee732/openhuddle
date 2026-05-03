import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

interface Props {
  onSend: (content: string) => void;
  onTyping: (started: boolean) => void;
  error: string | null;
}

const TYPING_IDLE_MS = 2000;

function describeError(reason: string): string {
  switch (reason) {
    case "empty_message": return "Message can't be empty.";
    case "message_too_long": return "Message too long (max 8000 chars).";
    default: return `Error: ${reason}`;
  }
}

export function MessageComposer({ onSend, onTyping, error }: Props): JSX.Element {
  const [content, setContent] = useState("");
  const isTypingRef = useRef(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setTypingState = useCallback((started: boolean): void => {
    if (isTypingRef.current === started) return;
    isTypingRef.current = started;
    onTyping(started);
  }, [onTyping]);

  const clearIdleTimer = (): void => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  };

  const handleChange = (newContent: string): void => {
    setContent(newContent);
    if (newContent.trim().length === 0) {
      setTypingState(false);
      clearIdleTimer();
      return;
    }
    setTypingState(true);
    clearIdleTimer();
    idleTimerRef.current = setTimeout(() => {
      setTypingState(false);
      idleTimerRef.current = null;
    }, TYPING_IDLE_MS);
  };

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (content.trim().length === 0) return;
    onSend(content);
    setContent("");
    setTypingState(false);
    clearIdleTimer();
  };

  // Stop "typing" when the composer unmounts (e.g., disconnect).
  useEffect(() => {
    return (): void => {
      clearIdleTimer();
      if (isTypingRef.current) {
        isTypingRef.current = false;
        onTyping(false);
      }
    };
  }, [onTyping]);

  const canSend = content.trim().length > 0;

  return (
    <form className="composer" onSubmit={handleSubmit}>
      {error && <p className="error">{describeError(error)}</p>}
      <div className="composer-row">
        <input
          type="text"
          placeholder="Type a message…"
          value={content}
          onChange={(e) => handleChange(e.target.value)}
        />
        <button type="submit" disabled={!canSend}>Send</button>
      </div>
    </form>
  );
}
