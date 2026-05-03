// M5: compaction agent task.
// Auto-trigger at ~80% of model context window; manual /compact also.
// Snapshots event seq at start; non-destructive (produces summary anchor).
// Subsequent Claude calls use the anchor + post-anchor events as context.
export {};
