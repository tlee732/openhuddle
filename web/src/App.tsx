import { JoinDialog } from "./components/JoinDialog";
import { ChatView } from "./components/ChatView";
import { useSession } from "./hooks/useSession";
import { tokenFromUrl } from "./lib/tokenFromUrl";

export function App(): JSX.Element {
  const token = tokenFromUrl();
  const {
    state,
    sendJoin,
    sendMessage,
    sendTyping,
    cancelAgentTask,
    clearAgentError,
  } = useSession(token);

  if (!token) {
    return (
      <div className="error-page">
        <h1>openhuddle</h1>
        <p>This URL is missing a session token.</p>
        <p>Ask the host to share the link from <code>openhuddle start</code>.</p>
      </div>
    );
  }

  if (!state.joined) {
    return (
      <JoinDialog
        onJoin={sendJoin}
        error={state.joinError}
        status={state.status}
      />
    );
  }

  return (
    <ChatView
      events={state.events}
      participants={state.participants}
      composerError={state.composerError}
      agentError={state.agentError}
      status={state.status}
      myNickname={state.myNickname}
      myConnectionId={state.myConnectionId}
      typingByConnId={state.typingByConnId}
      agentTasks={state.agentTasks}
      artifactContent={state.artifactContent}
      previousArtifactContent={state.previousArtifactContent}
      artifactUpdatedAt={state.artifactUpdatedAt}
      artifactSeq={state.artifactSeq}
      onSendMessage={sendMessage}
      onTyping={sendTyping}
      onCancelAgentTask={cancelAgentTask}
      onClearAgentError={clearAgentError}
    />
  );
}
