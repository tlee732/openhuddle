// React import for the classic JSX runtime (tsx in tests). See MessageItem.tsx
// for the project convention.
import React, { useEffect, useRef, useState } from "react";
import { renderMarkdown } from "../lib/renderMarkdown";

void React;

interface Props {
  content: string | null;
  updatedAt: number | null;
}

function formatRelative(now: number, ts: number): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function ArtifactPanel({ content, updatedAt }: Props): JSX.Element {
  // Toggle a `pulse` class for ~900ms after each content change. We deliberately
  // don't re-mount the body via `key` — that would discard the user's scroll
  // position and any active text selection on every Edit, which is intolerable
  // when Claude appends to a long artifact while the user is reading it. Class
  // toggle preserves DOM identity; the keyframe restart is forced by removing
  // and reapplying the class via render.
  const [pulsing, setPulsing] = useState(false);
  const lastContentRef = useRef<string | null>(content);
  useEffect(() => {
    if (content !== lastContentRef.current) {
      lastContentRef.current = content;
      setPulsing(true);
      const id = setTimeout(() => setPulsing(false), 900);
      return (): void => clearTimeout(id);
    }
  }, [content]);

  // Re-render once a minute so the relative time stays fresh while the user
  // sits on the artifact tab. Cheap (single setInterval), but skip when there's
  // nothing to time.
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    if (updatedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return (): void => clearInterval(id);
  }, [updatedAt]);

  if (content === null) {
    return (
      <div className="artifact-panel empty">
        <p className="empty-message">No artifact yet — Claude hasn't written one.</p>
      </div>
    );
  }
  const html = renderMarkdown(content);
  const subtitle = updatedAt === null ? null : `Updated ${formatRelative(Date.now(), updatedAt)}`;
  return (
    <div className="artifact-panel">
      {subtitle && <div className="artifact-meta">{subtitle}</div>}
      <div
        className={`artifact-body markdown${pulsing ? " pulse" : ""}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
