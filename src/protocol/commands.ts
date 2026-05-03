// Commands sent from clients to the server over WebSocket.
// The discriminated union will grow as milestones land.

export type Command =
  | { cmd: "ping" }
  // M1+: join, send_message, typing, resume_from
  ;
