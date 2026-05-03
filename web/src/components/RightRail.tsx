// Two-tab right rail: Participants ↔ Artifact. Single column so the tabs
// share one panel of screen real estate without expanding the layout to three
// columns. Tab state is local to this component.

import { useState } from "react";
import type { Participant } from "../types";
import { PresenceSidebar } from "./PresenceSidebar";
import { ArtifactPanel } from "./ArtifactPanel";

type Tab = "participants" | "artifact";

interface Props {
  participants: Participant[];
  myConnectionId: string | null;
  typingByConnId: Record<string, string>;
  artifactContent: string | null;
}

export function RightRail({
  participants,
  myConnectionId,
  typingByConnId,
  artifactContent,
}: Props): JSX.Element {
  const [tab, setTab] = useState<Tab>("participants");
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
          <ArtifactPanel content={artifactContent} />
        )}
      </div>
    </aside>
  );
}
