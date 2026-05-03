interface Props {
  status: string;
}

export function ConnectionStatus({ status }: Props): JSX.Element {
  const label =
    status === "open" ? "online"
    : status === "connecting" ? "connecting…"
    : "disconnected — reconnecting";
  return <span className={`connection-status ${status}`}>● {label}</span>;
}
