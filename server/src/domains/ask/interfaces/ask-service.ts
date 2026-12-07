// "Ask your budget": a question answered by Claude, which reads your data through read-only
// tools. AskService (../ask-service.ts) fills these.

/** An earlier turn of the conversation as the app sends it; anything but plain text is dropped. */
export type AskTurn = { role?: unknown; content?: unknown };

/** Claude's answer, and the tools it used to get there. */
export type AskAnswer = { answer: string; tools_used: string[]; truncated?: boolean };

export interface IReadonlyAskService {
  /** Asks Claude; throws a ClaudeError (see friendlyAskError) when the call fails. */
  askQuestion(today: string, question: string, history?: AskTurn[]): Promise<AskAnswer>;
}
