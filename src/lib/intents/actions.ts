/**
 * App Intent invocations (Siri / Shortcuts / Spotlight) arrive as untyped `{ name, params }`
 * records persisted by native code. Validate them here before they touch app state.
 */
export type IntentAction =
  /** Answer in the app with the user's own models (normal routing, consent and cost logging). */
  | { kind: 'ask'; question: string }
  /** Already answered natively by Apple's on-device model; save it as a chat. */
  | { kind: 'recordAnswer'; question: string; answer: string; model: string }
  | { kind: 'newChat' }
  | { kind: 'invalid'; reason: string };

const MAX_QUESTION = 20_000;

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, MAX_QUESTION) : null;
}

export function parseInvocation(inv: { name: string; params: Record<string, unknown> }): IntentAction {
  switch (inv.name) {
    case 'ask': {
      const question = text(inv.params.question);
      return question ? { kind: 'ask', question } : { kind: 'invalid', reason: 'empty question' };
    }
    case 'recordAnswer': {
      const question = text(inv.params.question);
      const answer = text(inv.params.answer);
      if (!question || !answer) return { kind: 'invalid', reason: 'missing question or answer' };
      return { kind: 'recordAnswer', question, answer, model: text(inv.params.model) ?? 'Apple on-device model' };
    }
    case 'newChat':
      return { kind: 'newChat' };
    default:
      return { kind: 'invalid', reason: `unknown intent "${inv.name}"` };
  }
}

/**
 * Delivery is at-least-once: the same invocation can be handed over again after a crash or a
 * JavaScript reload. Keeps the most recent ids so each one is acted on exactly once.
 */
export class HandledIds {
  private ids: string[];

  constructor(
    initial: string[] = [],
    private readonly limit = 200,
  ) {
    this.ids = initial.slice(-limit);
  }

  has(id: string): boolean {
    return this.ids.includes(id);
  }

  add(id: string): string[] {
    if (!this.has(id)) this.ids = [...this.ids, id].slice(-this.limit);
    return this.ids;
  }
}
