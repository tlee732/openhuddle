// React import for the classic JSX runtime (tsx in tests). See MessageItem.tsx
// for the project convention.
import React, { useEffect, useRef, useState } from "react";
import { renderMarkdown } from "../lib/renderMarkdown";
import { clampArtifactWidth } from "../lib/unreadBadge";

void React;

interface Props {
  content: string | null;
  updatedAt: number | null;
  width: number;
  onClose: () => void;
  onWidthChange: (w: number) => void;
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

export function ArtifactPanel({
  content,
  updatedAt,
  width,
  onClose,
  onWidthChange,
}: Props): JSX.Element {
  // Pulse class toggles for ~900ms after each content change. NOT a key
  // re-mount: that would discard the user's scroll position and active text
  // selection on every Edit, which is intolerable when Claude appends to a
  // long artifact while the user is reading it.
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

  // Re-render once every 30s so "Updated 2m ago" stays fresh while the user
  // sits on the panel. Skip when there's nothing to time.
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    if (updatedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return (): void => clearInterval(id);
  }, [updatedAt]);

  // Drag-to-resize: track the starting cursor X and panel width when the user
  // grabs the handle, then update via document-level mousemove so the drag
  // continues even if the cursor leaves the handle. Document-level mouseup
  // ends the drag.
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  useEffect(() => {
    function onMove(e: MouseEvent): void {
      if (!dragRef.current) return;
      // Handle is on the LEFT edge of the panel; dragging right shrinks the
      // panel (chat takes the freed space).
      const delta = e.clientX - dragRef.current.startX;
      onWidthChange(clampArtifactWidth(dragRef.current.startWidth - delta));
    }
    function onUp(): void {
      dragRef.current = null;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return (): void => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, [onWidthChange]);

  function startDrag(e: React.MouseEvent): void {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startWidth: width };
    // Body-level cursor + select disable so the cursor stays consistent and
    // text doesn't get accidentally selected mid-drag.
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  const subtitle = updatedAt === null ? null : `Updated ${formatRelative(Date.now(), updatedAt)}`;

  return (
    <aside className="artifact-panel-frame" style={{ width }}>
      <div
        className="resize-handle"
        onMouseDown={startDrag}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize artifact panel"
      />
      <header className="panel-header">
        <div className="panel-title-group">
          <h2>Artifact</h2>
          {subtitle && <span className="panel-subtitle">{subtitle}</span>}
        </div>
        <button
          className="panel-close"
          onClick={onClose}
          aria-label="Close artifact"
          title="Close"
        >
          ×
        </button>
      </header>
      {content === null ? (
        <div className="artifact-panel empty">
          <p className="empty-message">No artifact yet — Claude hasn't written one.</p>
        </div>
      ) : (
        <div className="artifact-panel">
          <div
            className={`artifact-body markdown${pulsing ? " pulse" : ""}`}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(content) }}
          />
        </div>
      )}
    </aside>
  );
}
