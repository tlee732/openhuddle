// Artifact panel — M3.5a stub. Renders the raw content as <pre>; M3.5c swaps
// in markdown rendering, last-updated timestamp, and the highlight pulse.

interface Props {
  content: string | null;
}

export function ArtifactPanel({ content }: Props): JSX.Element {
  if (content === null) {
    return (
      <div className="artifact-panel empty">
        <p className="empty-message">No artifact yet — Claude hasn't written one.</p>
      </div>
    );
  }
  return (
    <div className="artifact-panel">
      <pre className="artifact-body">{content}</pre>
    </div>
  );
}
