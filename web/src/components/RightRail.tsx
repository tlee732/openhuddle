// React import — see MessageItem.tsx for the project convention.
import React, { useEffect, useState } from "react";
import type { Participant } from "../types";
import { PresenceSidebar } from "./PresenceSidebar";
import { ArtifactPanel } from "./ArtifactPanel";

void React;

type Tab = "participants" | "artifact";

// Pure predicate so the unread-badge logic is testable without a render
// harness. The badge fires when the user is NOT on the artifact tab AND the
// latest artifactSeq has advanced beyond what was last acknowledged. seenSeq
// === null means "user has never opened the artifact in this session" and the
// badge does fire — a user joining mid-flight, who just saw the rail mount
// before any artifact event arrives, deserves the dot the moment one shows up.
export function shouldShowUnreadBadge(
  tab: Tab,
  artifactSeq: number | null,
  seenSeq: number | null,
): boolean {
  if (tab === "artifact") return false;
  if (artifactSeq === null) return false;
  if (seenSeq === null) return true;
  return artifactSeq > seenSeq;
}

interface Props {
  participants: Participant[];
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
  artifactContent: string | null;
  artifactUpdatedAt: number | null;
  artifactSeq: number | null;
}

export function RightRail({
  participants,
  myConnectionId,
  typingByConnId,
  artifactContent,
  artifactUpdatedAt,
  artifactSeq,
}: Props): JSX.Element {
  const [tab, setTab] = useState<Tab>("participants");
  // Track the artifactSeq the user has acknowledged by viewing the Artifact
  // tab. The unread badge fires whenever artifactSeq advances past this. Reset
  // when the user clicks the Artifact tab (acknowledging current state).
  const [seenSeq, setSeenSeq] = useState<number | null>(artifactSeq);
  useEffect(() => {
    if (tab === "artifact" && artifactSeq !== null) {
      setSeenSeq(artifactSeq);
    }
  }, [tab, artifactSeq]);
  const hasUnread = shouldShowUnreadBadge(tab, artifactSeq, seenSeq);

  return (
    <aside className="right-rail">
      <div className="rail-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === "participants"}
          className={`rail-tab ${tab === "participants" ? "active" : ""}`}
          onClick={() => setTab("participants")}
        >
          Participants · {participants.length}
        </button>
        <button
          role="tab"
          aria-selected={tab === "artifact"}
          className={`rail-tab ${tab === "artifact" ? "active" : ""}`}
          onClick={() => setTab("artifact")}
        >
          Artifact
          {hasUnread && <span className="unread-dot" aria-label="unread updates" />}
        </button>
      </div>
      <div className="rail-body">
        {tab === "participants" ? (
          <PresenceSidebar
            participants={participants}
            myConnectionId={myConnectionId}
            typingByConnId={typingByConnId}
          />
        ) : (
          <ArtifactPanel content={artifactContent} updatedAt={artifactUpdatedAt} />
        )}
      </div>
    </aside>
  );
}
