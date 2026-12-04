/**
 * Fits conversation history into a local model's context window.
 *
 * Never silent (§8, §11): the result says exactly what was left out, and the chat engine records
 * it as a visible event in the conversation and on the turn itself.
 */

export interface ContextFitInput {
  systemTokens: number;
  /** History, oldest first. The last entry is the new user message. */
  messages: { role: 'user' | 'assistant'; tokens: number }[];
  contextTokens: number;
  /** Tokens reserved for the reply. */
  reserveForOutput: number;
}

export type ContextFit =
  | { ok: true; firstIncluded: number; droppedCount: number; droppedTokens: number; promptTokens: number }
  | { ok: false; reason: 'message-too-long'; required: number; available: number };

export function fitContext(input: ContextFitInput): ContextFit {
  const available = input.contextTokens - input.reserveForOutput - input.systemTokens;
  const msgs = input.messages;
  const n = msgs.length;
  const last = msgs[n - 1]?.tokens ?? 0;
  if (last > available) {
    return { ok: false, reason: 'message-too-long', required: last + input.systemTokens + input.reserveForOutput, available: input.contextTokens };
  }
  let used = 0;
  let first = n;
  for (let i = n - 1; i >= 0; i--) {
    const t = msgs[i]!.tokens;
    if (used + t > available) break;
    used += t;
    first = i;
  }
  // History sent to the model must not start with an assistant reply.
  while (first < n - 1 && msgs[first]!.role === 'assistant') {
    used -= msgs[first]!.tokens;
    first += 1;
  }
  let droppedTokens = 0;
  for (let i = 0; i < first; i++) droppedTokens += msgs[i]!.tokens;
  return { ok: true, firstIncluded: first, droppedCount: first, droppedTokens, promptTokens: used + input.systemTokens };
}

export function describeDrop(droppedCount: number, contextTokens: number): string {
  const what = droppedCount === 1 ? '1 earlier message' : `${droppedCount} earlier messages`;
  return `${what} didn’t fit in this on-device model’s ${contextTokens.toLocaleString()}-token context and weren’t sent with this turn. They’re still saved here. Switch to a cloud model or start a new chat to include them.`;
}
