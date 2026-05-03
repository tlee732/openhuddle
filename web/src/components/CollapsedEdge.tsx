// Thin clickable strip rendered in place of a hidden panel. Shows a chevron
// pointing INTO the chat area (the direction the panel will expand back to).
// Always slightly visible so the user knows the panel is hideable; hover
// widens the strip and brightens the chevron so it reads as a clear button.
//
// React import — see MessageItem.tsx for the project convention.
import React from "react";

void React;

interface Props {
  // Which side of the chat area this strip lives on. Determines the chevron
  // direction (left strip → `›` to expand right, right strip → `‹` to expand
  // left) and the border placement.
  side: "left" | "right";
  // Label used for the aria-label and tooltip — describes the panel that
  // would re-open ("Show participants", "Show artifact").
  label: string;
  // True when the panel was closed AND new content arrived since — surfaces a
  // small dot at the top of the strip so the user knows there's a reason to
  // open it.
  hasUnread?: boolean;
  onExpand: () => void;
}

export function CollapsedEdge({ side, label, hasUnread, onExpand }: Props): JSX.Element {
  // Strip arrow points INTO the chat — left strip points right (panel re-
  // expands to the right), right strip points left.
  const chevron = side === "left" ? "›" : "‹";
  return (
    <button
      type="button"
      className={`collapsed-edge ${side}`}
      onClick={onExpand}
      aria-label={label}
      title={label}
    >
      <span className="collapsed-edge-chevron">{chevron}</span>
      {hasUnread && <span className="collapsed-edge-unread" aria-hidden="true" />}
    </button>
  );
}
