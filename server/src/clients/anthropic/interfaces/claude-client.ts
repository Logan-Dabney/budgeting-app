// What the server asks of Claude (Anthropic's API) for Ask: the interface
// claude-client.ts fills. Types only.

/** One content block of Claude's reply: text, or a call to one of the tools. */
export type ClaudeBlock = {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
};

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
