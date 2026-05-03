// Unread-badge predicate. Used by the header's artifact toggle button to show
// a dot when the artifact has new content the user hasn't acknowledged.
//
// `seenSeq === null` means "user has never opened the artifact panel"; we
// still fire the badge — a user joining a session mid-flight, who sees the
// header before any artifact event arrives, deserves the dot the moment one
// shows up. The header tracks `seenSeq` and updates it whenever the user
// opens (or focuses) the artifact panel.

export function shouldShowUnreadBadge(
  artifactOpen: boolean,
  artifactSeq: number | null,
  seenSeq: number | null,
): boolean {
  if (artifactOpen) return false;
  if (artifactSeq === null) return false;
  if (seenSeq === null) return true;
  return artifactSeq > seenSeq;
}

// Pure clamp for the artifact panel width. Keeps the resize logic and the
// initial-width logic in sync; tested without a render harness.
export const ARTIFACT_MIN_WIDTH = 280;
export const ARTIFACT_MAX_WIDTH = 800;
export const ARTIFACT_DEFAULT_WIDTH = 380;

export function clampArtifactWidth(w: number): number {
  if (!Number.isFinite(w)) return ARTIFACT_DEFAULT_WIDTH;
  return Math.max(ARTIFACT_MIN_WIDTH, Math.min(ARTIFACT_MAX_WIDTH, w));
}
