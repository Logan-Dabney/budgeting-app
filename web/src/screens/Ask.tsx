import { useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { PersonContext, useIsOwner } from '../hooks/usePerson.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

const EXAMPLES = [
  'How much did I spend eating out last month?',
  'What are my biggest subscriptions?',
  'Am I on track this month?',
  'When will I be debt-free?',
  'What did I spend at Amazon this year?',
];

// Each person's own: they may share a phone, and it stays when the app locks.
const keyOf = (name: string) => `budget.ask.${name}`;
// One message in the conversation.
interface Message {
  role: 'user' | 'assistant';
  content: string;
}

const load = (name: string | null): Message[] => {
  if (name === null) return [];
  try {
    return JSON.parse(sessionStorage.getItem(keyOf(name)) || '[]');
  } catch {
    return [];
  }
};

export default function Ask() {
  const name = useContext(PersonContext)?.name ?? null;
  return <Conversation key={name} name={name} />;
}

/** `name` is null until it's known who is signed in; nothing is kept or shown again meanwhile. */
function Conversation({ name }: { name: string | null }) {
  const isOwner = useIsOwner();
  const status = useApi(() => api('/ask'), []);
  const [messages, setMessages] = useState(() => load(name));
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (name !== null) sessionStorage.setItem(keyOf(name), JSON.stringify(messages.slice(-20)));
    } catch {
      /* ignore */
    }
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy, name]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setError(null);
    setQuestion('');
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((m) => [...m, { role: 'user', content: q }]);
    setBusy(true);
    try {
      const res = await api('/ask', { method: 'POST', body: { question: q, history } });
      setMessages((m) => [...m, { role: 'assistant', content: res.answer }]);
    } catch (err) {
      setError(err);
      setMessages((m) => m.slice(0, -1));
      setQuestion(q);
    } finally {
      setBusy(false);
    }
  };

  if (status.error) return <ErrorNote error={status.error} onRetry={status.reload} />;
  if (!status.data) return <LoadingRows label="Loading Ask" rows={2} />;
  if (!status.data.enabled) {
    return (
      <section className="card">
        <h2>Ask your budget</h2>
        <p>Ask questions like “how much did I spend on dining last month?” and get answers from your own data.</p>
        <p className="muted small">
          {isOwner ? (
            <>
              This uses Claude, so the server needs an Anthropic API key. Get one at console.anthropic.com and enter it
              in <a href="#/settings/services">Settings › Keys and services</a>.
            </>
          ) : (
            'This uses Claude, and needs a key only the person who runs this app can add.'
          )}
        </p>
      </section>
    );
  }

  return (
    <section className="card ask">
      <div className="row-head">
        <h2>Ask your budget</h2>
        {messages.length > 0 && (
          <button className="link" onClick={() => setMessages([])}>
            Clear
          </button>
        )}
      </div>
      {messages.length === 0 && (
        <>
          <p className="muted small">Ask anything about your spending, bills, goals or debt.</p>
          <ul className="chips">
            {EXAMPLES.map((e) => (
              <li key={e}>
                <button className="chip" onClick={() => send(e)}>
                  {e}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="chat" aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.content}
          </div>
        ))}
        {busy && (
          <div className="bubble assistant thinking" aria-label="Thinking">
            <span />
            <span />
            <span />
          </div>
        )}
        <div ref={end} />
      </div>
      <ErrorNote error={error} />
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          send(question);
        }}
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask a question"
          aria-label="Your question"
          maxLength={2000}
        />
        <button className="primary" disabled={busy || !question.trim()}>
          Ask
        </button>
      </form>
      <p className="muted small">
        Answers come from Claude. Your question and the data it looks up are sent to Anthropic to answer it.
      </p>
    </section>
  );
}
