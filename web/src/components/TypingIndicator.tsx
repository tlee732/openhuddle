interface Props {
  nicknames: string[];
}

export function TypingIndicator({ nicknames }: Props): JSX.Element | null {
  if (nicknames.length === 0) return <div className="typing-indicator placeholder">&nbsp;</div>;
  const verb = nicknames.length === 1 ? "is" : "are";
  let names: string;
  if (nicknames.length === 1) names = nicknames[0];
  else if (nicknames.length === 2) names = `${nicknames[0]} and ${nicknames[1]}`;
  else names = `${nicknames.length} people`;
  return <div className="typing-indicator">{names} {verb} typing…</div>;
}
