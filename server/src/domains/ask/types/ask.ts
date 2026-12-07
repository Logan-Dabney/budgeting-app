// The shapes AskService takes and returns (../interfaces/ask-service.ts).

/** An earlier turn of the conversation as the app sends it; anything but plain text is dropped. */
export type AskTurn = { role?: unknown; content?: unknown };

/** Claude's answer, and the tools it used to get there. */
export type AskAnswer = { answer: string; tools_used: string[]; truncated?: boolean };
