// M3: PreToolUse + PostToolUse hooks.
//
// PreToolUse:
//   - Read/Glob/Grep: deny if path is outside the workspace root.
//   - Edit/Write: deny if file_path !== artifact_path.
//   - Broadcast `agent_tool_call` event for live presence ("Claude is reading X").
//
// PostToolUse:
//   - Broadcast `agent_tool_result` event.
//   - On Edit/Write success: broadcast `artifact_updated` with the new content.
//
// Phase 2: this is also where host-approval flows attach for mutating tools beyond the artifact.
export {};
