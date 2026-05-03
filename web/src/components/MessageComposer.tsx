import { useState, type FormEvent } from "react";

interface Props {
  onSend: (content: string) => void;
  error: string | null;
}

function describeError(reason: string): string {
  switch (reason) {
    case "empty_message": return "Message can't be empty.";
    case "message_too_long": return "Message too long (max 8000 chars).";
    default: return `Error: ${reason}`;
  }
}

export function MessageComposer({ onSend, error }: Props): JSX.Element {
  const [content, setContent] = useState("");
  const trimmed = content.trim();
  const canSend = trimmed.length > 0;

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (!canSend) return;
    onSend(content);
    setContent("");
  };

  return (
    <form className="composer" onSubmit={handleSubmit}>
      {error && <p className="error">{describeError(error)}</p>}
      <div className="composer-row">
        <input
          type="text"
          placeholder="Type a message…"
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <button type="submit" disabled={!canSend}>Send</button>
      </div>
    </form>
  );
}
