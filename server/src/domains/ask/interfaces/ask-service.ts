// "Ask your budget": a question answered by Claude, which reads your data through read-only
// tools. AskService (../ask-service.ts) fills these.
import type { AskTurn, AskAnswer } from '../types/ask.ts';

export interface IReadonlyAskService {
  /** Whether Ask is on (an Anthropic API key is set). */
  hasClaudeClient(): boolean;
  /** Asks Claude; throws a ClaudeError (see friendlyAskError) when the call fails. */
  askQuestion(today: string, question: string, history?: AskTurn[]): Promise<AskAnswer>;
}
