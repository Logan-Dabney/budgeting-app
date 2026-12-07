// The shapes the Claude client and its interface use. Types only.

/** One content block of Claude's reply: text, or a call to one of the tools. */
export type ClaudeBlock = {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
};

/** The SDK method the client uses (tests pass a stand-in shaped like Anthropic's SDK). */
export type AnthropicSdk = {
  beta: { messages: { create(params: object): Promise<unknown> } };
};
