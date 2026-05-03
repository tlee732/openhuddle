import { useState, type FormEvent } from "react";

interface Props {
  onJoin: (nickname: string) => void;
  error: string | null;
  status: string;
}

function describeError(reason: string): string {
  switch (reason) {
    case "nickname_taken": return "That nickname is taken — try another.";
    case "invalid_nickname": return "Nickname must be 1–32 chars and not a reserved word.";
    case "already_joined": return "You're already joined in this tab.";
    default: return `Error: ${reason}`;
  }
}

export function JoinDialog({ onJoin, error, status }: Props): JSX.Element {
  const [nickname, setNickname] = useState("");
  const trimmed = nickname.trim();
  const canJoin = trimmed.length > 0 && status === "open";

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (canJoin) onJoin(trimmed);
  };

  return (
    <div className="join-dialog">
      <h2>Join openhuddle</h2>
      <form onSubmit={handleSubmit}>
        <label htmlFor="nickname">Your nickname</label>
        <input
          id="nickname"
          type="text"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          autoFocus
          maxLength={32}
          placeholder="e.g., Alice — product"
        />
        {error && <p className="error">{describeError(error)}</p>}
        {status !== "open" && <p className="status-note">Connecting…</p>}
        <button type="submit" disabled={!canJoin}>Join</button>
      </form>
    </div>
  );
}
