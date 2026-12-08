// What the server asks of Claude (Anthropic's API) for Ask: the interface
// claude-client.ts fills. Interfaces only; the shapes are in ../types/.
import type { ClaudeBlock } from '../types/claude-client.ts';

export interface IClaudeClient {
  /**
   * One turn of the Ask conversation. A failure Anthropic answered (or a
   * connection failure) rejects with a ClaudeError: the status and message the
   * app shows, never the request (it holds the person's financial data).
   */
  reply(request: {
    system: string;
    tools: object[];
    messages: object[];
  }): Promise<{ content: ClaudeBlock[]; stop_reason: string | null }>;
}
