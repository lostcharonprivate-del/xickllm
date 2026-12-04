import { describe, expect, it } from 'vitest';

import { HandledIds, parseInvocation } from './actions';

describe('parseInvocation', () => {
  it('accepts well-formed invocations', () => {
    expect(parseInvocation({ name: 'ask', params: { question: '  What is 2+2?  ' } })).toEqual({ kind: 'ask', question: 'What is 2+2?' });
    expect(parseInvocation({ name: 'newChat', params: {} })).toEqual({ kind: 'newChat' });
    expect(
      parseInvocation({ name: 'recordAnswer', params: { question: 'Hi', answer: 'Hello!', model: 'Apple on-device model' } }),
    ).toEqual({ kind: 'recordAnswer', question: 'Hi', answer: 'Hello!', model: 'Apple on-device model' });
  });

  it('rejects empty or malformed parameters instead of creating empty chats', () => {
    expect(parseInvocation({ name: 'ask', params: { question: '   ' } }).kind).toBe('invalid');
    expect(parseInvocation({ name: 'ask', params: { question: 42 } }).kind).toBe('invalid');
    expect(parseInvocation({ name: 'recordAnswer', params: { question: 'q' } }).kind).toBe('invalid');
    expect(parseInvocation({ name: 'deleteEverything', params: {} }).kind).toBe('invalid');
  });

  it('bounds question length', () => {
    const a = parseInvocation({ name: 'ask', params: { question: 'x'.repeat(50_000) } });
    expect(a.kind === 'ask' && a.question.length).toBe(20_000);
  });
});

describe('HandledIds', () => {
  it('acts on each invocation once and keeps a bounded history', () => {
    const ids = new HandledIds([], 3);
    expect(ids.has('a')).toBe(false);
    ids.add('a');
    ids.add('a');
    expect(ids.add('b')).toEqual(['a', 'b']);
    ids.add('c');
    expect(ids.add('d')).toEqual(['b', 'c', 'd']);
    expect(ids.has('a')).toBe(false);
  });
});
