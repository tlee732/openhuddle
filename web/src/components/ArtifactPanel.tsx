// React import for the classic JSX runtime (tsx in tests). See MessageItem.tsx
// for the project convention.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { renderMarkdown } from "../lib/renderMarkdown";
import { clampArtifactWidth } from "../lib/unreadBadge";
import { diffArtifact } from "../lib/artifactDiff";

void React;

interface Props {
  content: string | null;
  // Previous artifact content; null until the second update fires. When non-
  // null AND different from `content`, the Diff toggle is enabled.
  previousContent: string | null;
  updatedAt: number | null;
  width: number;
  onClose: () => void;
  onWidthChange: (w: number) => void;
}

type ViewMode = "rendered" | "diff";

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
  previousContent,
  updatedAt,
  width,
  onClose,
  onWidthChange,
}: Props): JSX.Element {
  // Pulse class toggles for ~900ms after each content change. NOT a key
  // re-mount: that would discard the user's scroll position and active text
  // selection on every Edit.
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

  // Re-render once every 30s so "Updated 2m ago" stays fresh.
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    if (updatedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return (): void => clearInterval(id);
  }, [updatedAt]);

  // View mode is local to the panel — switching back to Rendered always shows
  // the clean current content. Per the design discussion, the choice does
  // not persist across reloads.
  //
  // It also resets to "rendered" when the panel is closed and reopened,
  // because ChatView conditionally renders ArtifactPanel ({showArtifact &&
  // <ArtifactPanel/>}) so closing unmounts this component and useState
  // re-initializes on remount. Don't lift this state to ChatView without
  // adding an explicit reset on showArtifact transitions — quietly preserving
  // viewMode across close+open is the bug we're avoiding here.
  const [viewMode, setViewMode] = useState<ViewMode>("rendered");

  // Diff is computed on demand (memoized on prev/curr) and only when there's
  // a previous to compare against. Computing in render is fine for typical
  // artifact sizes; useMemo keeps it off the hot path during streaming chunks
  // that don't touch the artifact.
  const diff = useMemo(() => {
    if (previousContent === null || content === null) return null;
    // Cheap short-circuit: identical strings need no diff. Skips the O(n*m)
    // word-level algorithm when Claude's Edit produced the same bytes (e.g.,
    // the model wrote-back the file unchanged) and when re-renders fire from
    // unrelated state changes that don't touch the artifact.
    if (previousContent === content) {
      return { annotated: content, added: 0, removed: 0 };
    }
    return diffArtifact(previousContent, content);
  }, [previousContent, content]);
  const canDiff = diff !== null;
  const hasChanges = diff !== null && (diff.added > 0 || diff.removed > 0);

  // Drag-to-resize: see M3.5d for the design notes.
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  useEffect(() => {
    function onMove(e: MouseEvent): void {
      if (!dragRef.current) return;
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
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  const subtitle = updatedAt === null ? null : `Updated ${formatRelative(Date.now(), updatedAt)}`;

  // Decide what HTML to inject. In diff mode with a meaningful diff, render
  // the annotated source; otherwise render the clean current content. Empty
  // diff (no changes since last edit) still uses the diff path so the user
  // sees their explicit toggle state honored — they get clean rendering with
  // a small banner above.
  let bodyHtml = "";
  if (content !== null) {
    if (viewMode === "diff" && diff !== null) {
      bodyHtml = renderMarkdown(diff.annotated);
    } else {
      bodyHtml = renderMarkdown(content);
    }
  }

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
        {/*
          Future multi-artifact slot: today this is just a static "Artifact"
          title. When we support multiple artifacts (PRD / tech design /
          mockups loaded into the same drawer), this wraps in a dropdown or
          tab strip and the body switches based on selection. Plumbing change
          would be: SessionState.artifactsById, server emits artifact_id on
          each artifact_updated, ArtifactPanel takes activeArtifactId.
        */}
        <div className="panel-title-group">
          <h2>Artifact</h2>
          {subtitle && <span className="panel-subtitle">{subtitle}</span>}
        </div>
        <div className="panel-header-controls">
          <button
            className={`view-toggle ${viewMode === "diff" ? "active" : ""}`}
            onClick={() => setViewMode((m) => (m === "rendered" ? "diff" : "rendered"))}
            disabled={!canDiff}
            title={
              !canDiff
                ? "Waiting for the next edit to compare against"
                : viewMode === "diff"
                ? "Show rendered view"
                : "Show diff against last edit"
            }
          >
            {viewMode === "diff" ? "Rendered" : "Diff"}
            {hasChanges && diff && (
              <span className="diff-counts">
                +{diff.added} −{diff.removed}
              </span>
            )}
          </button>
          <button
            className="panel-collapse"
            onClick={onClose}
            aria-label="Collapse artifact"
            title="Collapse"
          >
            ›
          </button>
        </div>
      </header>
      {content === null ? (
        <div className="artifact-panel empty">
          <p className="empty-message">No artifact yet — Claude hasn't written one.</p>
        </div>
      ) : (
        <div className="artifact-panel">
          {viewMode === "diff" && diff !== null && !hasChanges && (
            <div className="diff-banner">No changes since last edit.</div>
          )}
          <div
            className={`artifact-body markdown${pulsing ? " pulse" : ""}`}
            dangerouslySetInnerHTML={{ __html: bodyHtml }}
          />
        </div>
      )}
    </aside>
  );
}
