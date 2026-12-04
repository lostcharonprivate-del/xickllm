/**
 * §8 regression suite: the failure modes users cite when they abandon BYOK clients.
 * Runs the real TurnRunner + repositories against a real SQLite database (node:sqlite).
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TurnRunner, type TurnEvent, type TurnTarget } from '@/lib/chat/turnRunner';
import { migrate } from '@/lib/db/migrations';
import { createRepo } from '@/lib/db/repo';
import { ProviderError } from '@/lib/providers/errors';
import type { NormalizedChatChunk, NormalizedChatRequest } from '@/lib/providers/types';

import { openNodeDb } from './helpers/nodeSqlite';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup(path?: string) {
  const db = openNodeDb(path);
  await migrate(db);
  const repo = createRepo(db, { newId: randomUUID, now: () => Date.now() });
  return { db, repo };
}

function fakeTarget(
  impl: (req: NormalizedChatRequest) => AsyncGenerator<Omit<NormalizedChatChunk, 'seq'>>,
  over: Partial<TurnTarget> = {},
): TurnTarget & { requests: NormalizedChatRequest[] } {
  const requests: NormalizedChatRequest[] = [];
  return {
    target: 'cloud',
    providerKind: 'openai',
    endpointId: 'ep1',
    providerLabel: 'OpenAI',
    model: 'gpt-6-sol',
    modelLabel: 'GPT-6 Sol',
    routeReason: 'test',
    price: { input: 2, output: 10 },
    requests,
    stream: async function* (req) {
      requests.push(structuredClone({ ...req, signal: undefined }));
      let seq = 0;
      for await (const c of impl(req)) yield { ...c, seq: seq++ } as NormalizedChatChunk;
    },
    ...over,
  };
}

function runner(repo: Awaited<ReturnType<typeof setup>>['repo'], target: TurnTarget | (() => TurnTarget), events: TurnEvent[] = []) {
  return new TurnRunner({
    repo,
    resolveTarget: async () => ({ ok: true, target: typeof target === 'function' ? target() : target }),
    defaultSystemPrompt: () => 'default system prompt',
    generation: () => ({}),
    onEvent: (e) => events.push(e),
    checkpointMs: 0,
  });
}

describe('message ordering under rapid sends', () => {
  it('stores user₁ a₁ user₂ a₂ user₃ a₃ even when replies take different times', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    // First reply is slowest: without per-conversation serialisation, replies would interleave.
    const delays = [40, 1, 15];
    let call = 0;
    const target = fakeTarget(async function* (req) {
      const last = req.messages.at(-1)!.content;
      const delay = delays[call++]!;
      for (const word of `echo: ${last}`.split(' ')) {
        await sleep(delay / 3);
        yield { type: 'text', text: `${word} ` };
      }
      yield { type: 'done', finishReason: 'stop' };
    });
    const r = runner(repo, target);

    await Promise.all(['one', 'two', 'three'].map((t) => r.send(conv.id, t)));

    const msgs = await repo.listMessages(conv.id);
    expect(msgs.map((m) => [m.seq, m.role, m.content.trim()])).toEqual([
      [1, 'user', 'one'],
      [2, 'assistant', 'echo: one'],
      [3, 'user', 'two'],
      [4, 'assistant', 'echo: two'],
      [5, 'user', 'three'],
      [6, 'assistant', 'echo: three'],
    ]);
    // Each turn saw the previous reply in its history.
    expect(target.requests[2]!.messages.map((m) => m.content.trim())).toEqual(['one', 'echo: one', 'two', 'echo: two', 'three']);
  });

  it('reports queued messages while a reply is streaming', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    const target = fakeTarget(async function* () {
      await sleep(10);
      yield { type: 'text', text: 'ok' };
      yield { type: 'done', finishReason: 'stop' };
    });
    const r = runner(repo, target, events);
    await Promise.all([r.send(conv.id, 'a'), r.send(conv.id, 'b')]);
    const queued = events.filter((e): e is Extract<TurnEvent, { type: 'queued' }> => e.type === 'queued').map((e) => e.pending);
    expect(queued).toContainEqual(['b']);
    expect(queued.at(-1)).toEqual([]);
  });
});

describe('a sent message never visibly disappears', () => {
  it('stays pending while the target is being prepared (model load, consent) until its rows exist', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const target = fakeTarget(async function* () {
      yield { type: 'text', text: 'ok' };
      yield { type: 'done', finishReason: 'stop' };
    });
    const r = new TurnRunner({
      repo,
      resolveTarget: async () => {
        await gate; // e.g. waiting on the consent sheet
        return { ok: true, target };
      },
      defaultSystemPrompt: () => '',
      generation: () => ({}),
      onEvent: (e) => events.push(e),
    });
    const sent = r.send(conv.id, 'hello');
    await sleep(5);
    const lastQueued = () => events.filter((e): e is Extract<TurnEvent, { type: 'queued' }> => e.type === 'queued').at(-1)!.pending;
    expect(lastQueued()).toEqual(['hello']);
    expect(await repo.listMessages(conv.id)).toEqual([]);
    release();
    await sent;
    expect(lastQueued()).toEqual([]);
    const order = events.map((e) => e.type).filter((t) => t === 'queued' || t === 'started');
    // Dequeued exactly when the turn was stored: the final "queued: []" comes right before "started".
    expect(order.slice(-2)).toEqual(['queued', 'started']);
  });
});

describe('custom system prompts persist across app restarts', () => {
  it('uses the conversation’s saved system prompt after the database is reopened', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'llm-app-')), 'app.db');
    {
      const { db, repo } = await setup(path);
      const conv = await repo.createConversation({ systemPrompt: 'Answer like a pirate.' });
      await repo.updateConversation(conv.id, { systemPrompt: 'Answer like a pirate, briefly.' });
      db.close();
    }
    // "Restart": new connection, new runner.
    const { db, repo } = await setup(path);
    const [conv] = await repo.listConversations();
    expect(conv!.systemPrompt).toBe('Answer like a pirate, briefly.');
    const target = fakeTarget(async function* () {
      yield { type: 'text', text: 'Arr.' };
      yield { type: 'done', finishReason: 'stop' };
    });
    await runner(repo, target).send(conv!.id, 'hello');
    expect(target.requests[0]!.systemPrompt).toBe('Answer like a pirate, briefly.');
    db.close();
  });

  it('falls back to the app default only when the conversation has none', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(async function* () {
      yield { type: 'done', finishReason: 'stop' };
    });
    await runner(repo, target).send(conv.id, 'x');
    expect(target.requests[0]!.systemPrompt).toBe('default system prompt');
  });
});

describe('local context limits are never silent', () => {
  const localTarget = (contextTokens: number) =>
    fakeTarget(
      async function* () {
        yield { type: 'text', text: 'short reply' };
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } };
        yield { type: 'done', finishReason: 'stop' };
      },
      {
        target: 'local',
        providerKind: 'local',
        endpointId: null,
        providerLabel: 'On device',
        price: { input: 0, output: 0 },
        local: { contextTokens, reserveForOutput: 100, countTokens: async (t) => Math.ceil(t.length / 4) },
      },
    );

  it('records a visible notice and tells the turn how many messages were left out', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation({ systemPrompt: '' });
    const big = 'x'.repeat(400); // ~100 tokens (+8 framing) each
    const roomy = runner(repo, localTarget(100_000));
    for (let i = 0; i < 3; i++) await roomy.send(conv.id, `${i} ${big}`);

    const tight = localTarget(400);
    await runner(repo, tight).send(conv.id, `final ${big}`);

    const msgs = await repo.listMessages(conv.id);
    const event = msgs.find((m) => m.role === 'event');
    expect(event?.content).toMatch(/earlier messages didn’t fit in this on-device model’s 400-token context/);
    const last = msgs.at(-1)!;
    expect(last.role).toBe('assistant');
    expect(last.droppedCount).toBeGreaterThan(0);
    expect(event!.seq).toBe(last.seq - 1);
    // Only what fits was sent, and it starts with a user turn.
    const sent = tight.requests[0]!.messages;
    expect(sent[0]!.role).toBe('user');
    expect(sent.at(-1)!.content).toContain('final');
    expect(sent.length).toBeLessThan(7);
  });

  it('shows an explanation instead of truncating a message that alone exceeds the window', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation({ systemPrompt: '' });
    const target = localTarget(300);
    await runner(repo, target).send(conv.id, 'y'.repeat(4000));
    const msgs = await repo.listMessages(conv.id);
    expect(msgs.at(-1)).toMatchObject({ role: 'assistant', status: 'error' });
    expect(msgs.at(-1)!.error).toMatch(/more than this on-device model’s 300-token context/);
    expect(target.requests).toHaveLength(0);
  });
});

describe('interrupted and failed turns', () => {
  it('marks replies cut off by an app kill as interrupted, keeping checkpointed text', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'llm-app-')), 'app.db');
    let convId = '';
    {
      const { db, repo } = await setup(path);
      const conv = await repo.createConversation();
      convId = conv.id;
      const rows = await repo.beginTurn(conv.id, 'tell me a story', {
        target: 'cloud',
        providerKind: 'openai',
        endpointId: 'ep1',
        model: 'm',
        modelLabel: 'M',
        routeReason: 'r',
      });
      await repo.saveProgress(rows.assistant.id, 'Once upon a', null);
      db.close(); // app killed mid-stream
    }
    const { repo } = await setup(path);
    expect(await repo.recoverInterrupted()).toBe(1);
    const last = (await repo.listMessages(convId)).at(-1)!;
    expect(last).toMatchObject({ status: 'interrupted', content: 'Once upon a' });
    expect(last.error).toMatch(/closed before this reply finished/);
  });

  it('keeps partial text when the user stops a reply', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(async function* (req) {
      for (let i = 0; i < 50; i++) {
        if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        yield { type: 'text', text: `w${i} ` };
        await sleep(2);
      }
      yield { type: 'done', finishReason: 'stop' };
    });
    const events: TurnEvent[] = [];
    const r = runner(repo, target, events);
    const done = r.send(conv.id, 'go');
    while (!events.some((e) => e.type === 'delta')) await sleep(1);
    r.stop(conv.id);
    await done;
    const last = (await repo.listMessages(conv.id)).at(-1)!;
    expect(last.status).toBe('stopped');
    expect(last.content.startsWith('w0')).toBe(true);
    expect(last.content.split(' ').filter(Boolean).length).toBeLessThan(50);
  });

  it('stores a readable, key-free error and retries in place', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    let attempt = 0;
    const target = fakeTarget(async function* () {
      if (attempt++ === 0) {
        throw new ProviderError({ kind: 'auth', message: 'bad key sk-proj-AAAAAAAAAAAAAAAAAAAAAAAA', providerDisplayName: 'OpenAI' });
      }
      yield { type: 'text', text: 'recovered' };
      yield { type: 'done', finishReason: 'stop' };
    });
    const r = runner(repo, target);
    await r.send(conv.id, 'hi');
    let last = (await repo.listMessages(conv.id)).at(-1)!;
    expect(last.status).toBe('error');
    expect(last.error).toBe('OpenAI rejected the API key. Check it in Models & Providers.');

    await r.retry(conv.id, last.id);
    const msgs = await repo.listMessages(conv.id);
    last = msgs.at(-1)!;
    expect(msgs).toHaveLength(2);
    expect(last).toMatchObject({ seq: 2, status: 'complete', content: 'recovered', error: null });
  });

  it('rejects a stream whose chunks arrive out of sequence', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target: TurnTarget = {
      ...fakeTarget(async function* () {}),
      stream: async function* () {
        yield { type: 'text', seq: 0, text: 'a' };
        yield { type: 'text', seq: 2, text: 'c' };
        yield { type: 'done', seq: 3, finishReason: 'stop' };
      },
    };
    await runner(repo, target).send(conv.id, 'x');
    const last = (await repo.listMessages(conv.id)).at(-1)!;
    expect(last.status).toBe('error');
    expect(last.content).toBe('a');
  });
});

describe('usage and consent', () => {
  it('records provider-reported usage and cost for cloud turns', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(async function* () {
      yield { type: 'text', text: 'ok' };
      yield { type: 'usage', usage: { inputTokens: 1_000_000, outputTokens: 100_000 } };
      yield { type: 'done', finishReason: 'stop' };
    });
    await runner(repo, target).send(conv.id, 'x');
    const last = (await repo.listMessages(conv.id)).at(-1)!;
    expect(last.costUSD).toBeCloseTo(2 + 1);
    const usage = await repo.listUsage(0);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ target: 'cloud', inputTokens: 1_000_000, priced: true });
  });

  it('marks cost as unknown (not $0) when the model has no price', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(
      async function* () {
        yield { type: 'text', text: 'ok' };
        yield { type: 'done', finishReason: 'stop' };
      },
      { price: null },
    );
    await runner(repo, target).send(conv.id, 'x');
    const [u] = await repo.listUsage(0);
    expect(u).toMatchObject({ priced: false });
  });

  it('stores nothing when the user declines the consent screen', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    const r = new TurnRunner({
      repo,
      resolveTarget: async () => ({ ok: false, reason: 'declined', message: 'Not sent.' }),
      defaultSystemPrompt: () => '',
      generation: () => ({}),
      onEvent: (e) => events.push(e),
    });
    await r.send(conv.id, 'private thought');
    expect(await repo.listMessages(conv.id)).toEqual([]);
    expect(events.find((e) => e.type === 'rejected')).toMatchObject({ text: 'private thought' });
  });

  it('shows which models answered on the conversation list', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const mk = (label: string, target: 'local' | 'cloud', providerKind: TurnTarget['providerKind']) =>
      fakeTarget(
        async function* () {
          yield { type: 'text', text: 'x' };
          yield { type: 'done', finishReason: 'stop' };
        },
        { modelLabel: label, target, providerKind },
      );
    await runner(repo, mk('Qwen3.5 4B', 'local', 'local')).send(conv.id, 'a');
    await runner(repo, mk('Claude Opus 5', 'cloud', 'anthropic')).send(conv.id, 'b');
    const [summary] = await repo.listConversations();
    expect(summary).toMatchObject({ title: 'a', models: ['Claude Opus 5', 'Qwen3.5 4B'], usedLocal: true, usedLan: false, usedCloud: true });
    expect((await repo.listConversations('nothing matches')).length).toBe(0);
    expect((await repo.listConversations('b')).length).toBe(1);

    // The user's own computer (LAN) is its own badge, not "On device".
    const lan = await repo.createConversation();
    await runner(repo, mk('llama3', 'local', 'custom')).send(lan.id, 'c');
    expect((await repo.listConversations('c'))[0]).toMatchObject({ usedLocal: false, usedLan: true, usedCloud: false });
  });

  it('previews a reply as plain text and the user’s own words as typed', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(async function* () {
      yield { type: 'text', text: '# Answer\n\nUse **bold** and `code`.' };
      yield { type: 'done', finishReason: 'stop' };
    });
    await runner(repo, target).send(conv.id, 'what is *this*?');
    expect((await repo.listConversations())[0]!.preview).toBe('Answer Use bold and code.');

    // A failed turn leaves the user's message last: shown exactly as typed.
    const failing = fakeTarget(async function* () {
      throw new ProviderError({ kind: 'network', message: 'offline', providerDisplayName: 'OpenAI' });
    });
    await runner(repo, failing).send(conv.id, 'and **this**?');
    expect((await repo.listConversations())[0]!.preview).toBe('and **this**?');
  });
});

const cloudMeta = { target: 'cloud', providerKind: 'openai', endpointId: 'ep1', model: 'm', modelLabel: 'M', routeReason: 'r' } as const;

const lastQueued = (events: TurnEvent[]) =>
  events.filter((e): e is Extract<TurnEvent, { type: 'queued' }> => e.type === 'queued').at(-1)?.pending;

/** Streams words until stopped, honouring the abort signal like a real adapter. */
const slowWords = () =>
  fakeTarget(async function* (req) {
    for (let i = 0; i < 200; i++) {
      if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      yield { type: 'text', text: `w${i} ` };
      await sleep(2);
    }
    yield { type: 'done', finishReason: 'stop' };
  });

describe('turns in different conversations at the same moment', () => {
  it('stores every turn instead of nesting one transaction inside another', async () => {
    const { repo } = await setup();
    const convs = await Promise.all([1, 2, 3].map(() => repo.createConversation()));
    const target = fakeTarget(async function* () {
      yield { type: 'text', text: 'ok' };
      yield { type: 'done', finishReason: 'stop' };
    });
    const events: TurnEvent[] = [];
    const r = runner(repo, target, events);
    await Promise.all(convs.map((c, i) => r.send(c.id, `q${i}`)));
    for (const [i, c] of convs.entries()) {
      expect((await repo.listMessages(c.id)).map((m) => [m.role, m.status, m.content])).toEqual([
        ['user', 'complete', `q${i}`],
        ['assistant', 'complete', 'ok'],
      ]);
    }
    expect(events.filter((e) => e.type === 'rejected')).toEqual([]);
  });

  it('never rolls back another conversation’s writes along with a failed turn', async () => {
    const { repo } = await setup();
    const b = await repo.createConversation();
    const rowsB = await repo.beginTurn(b.id, 'hi', cloudMeta);
    const [failed] = await Promise.all([
      repo.beginTurn('deleted-conversation', 'x', cloudMeta).then(
        () => false,
        () => true,
      ),
      repo.finishAssistant(rowsB.assistant.id, { status: 'complete', content: 'kept', reasoning: null }),
    ]);
    expect(failed).toBe(true);
    expect(await repo.getMessage(rowsB.assistant.id)).toMatchObject({ status: 'complete', content: 'kept' });
  });

  it('gives the text back to the composer when the turn can’t be stored', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    const broken = { ...repo, beginTurn: async () => Promise.reject(new Error('disk I/O error')) };
    const target = fakeTarget(async function* () {
      yield { type: 'done', finishReason: 'stop' };
    });
    await runner(broken, target, events).send(conv.id, 'hello');
    expect(events.find((e) => e.type === 'rejected')).toMatchObject({ text: 'hello' });
    expect(lastQueued(events)).toEqual([]);
    expect(target.requests).toHaveLength(0);
  });
});

describe('stopping', () => {
  it('records Stop before the first byte as stopped, not as a connection error', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(async function* (req) {
      // expo/fetch rejects a request cancelled before its headers with a plain FetchError, not an AbortError.
      await new Promise((_, reject) => req.signal?.addEventListener('abort', () => reject(new Error('fetch failed: cancelled'))));
    });
    const r = runner(repo, target);
    const done = r.send(conv.id, 'go');
    while (!r.activeConversations().includes(conv.id)) await sleep(1);
    r.stop(conv.id);
    await done;
    expect((await repo.listMessages(conv.id)).at(-1)).toMatchObject({ status: 'stopped', error: null, finishReason: 'aborted' });
  });

  it('logs the spend of a cloud reply the user stopped', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    const r = runner(repo, slowWords(), events);
    const done = r.send(conv.id, 'go');
    while (events.filter((e) => e.type === 'delta').length < 3) await sleep(1);
    r.stop(conv.id);
    await done;
    const last = (await repo.listMessages(conv.id)).at(-1)!;
    expect(last.status).toBe('stopped');
    expect(last.outputTokens).toBeGreaterThan(0);
    expect(last.costUSD).toBeGreaterThan(0);
    const usage = await repo.listUsage(0);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ target: 'cloud', outputTokens: last.outputTokens, costUSD: last.costUSD });
  });

  it('does not start on-device generation while the app is in the background', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const target = fakeTarget(
      async function* () {
        yield { type: 'text', text: 'should not run' };
        yield { type: 'done', finishReason: 'stop' };
      },
      {
        target: 'local',
        providerKind: 'local',
        endpointId: null,
        providerLabel: 'On device',
        price: { input: 0, output: 0 },
        local: { contextTokens: 4096, reserveForOutput: 100, countTokens: async (t) => Math.ceil(t.length / 4) },
      },
    );
    const r = new TurnRunner({
      repo,
      resolveTarget: async () => ({ ok: true, target }),
      defaultSystemPrompt: () => '',
      generation: () => ({}),
      onEvent: () => undefined,
      localUnavailable: () => 'Paused in the background.',
    });
    await r.send(conv.id, 'hi');
    expect(target.requests).toHaveLength(0);
    expect((await repo.listMessages(conv.id)).at(-1)).toMatchObject({ status: 'stopped', error: 'Paused in the background.', content: '' });
  });
});

describe('retrying onto a smaller on-device context is never silent', () => {
  it('writes the same visible notice as a new turn, and removes it when the retry fits', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation({ systemPrompt: '' });
    const big = 'x'.repeat(400);
    let fail = false;
    const cloud = fakeTarget(async function* () {
      if (fail) throw new ProviderError({ kind: 'network', message: 'offline', providerDisplayName: 'OpenAI' });
      yield { type: 'text', text: 'ok' };
      yield { type: 'done', finishReason: 'stop' };
    });
    const local = fakeTarget(
      async function* () {
        throw new ProviderError({ kind: 'server', message: 'Couldn’t load the model', providerDisplayName: 'On device' });
      },
      {
        target: 'local',
        providerKind: 'local',
        endpointId: null,
        providerLabel: 'On device',
        price: { input: 0, output: 0 },
        local: { contextTokens: 400, reserveForOutput: 100, countTokens: async (t) => Math.ceil(t.length / 4) },
      },
    );
    let current: TurnTarget = cloud;
    const r = runner(repo, () => current);
    for (let i = 0; i < 3; i++) await r.send(conv.id, `${i} ${big}`);
    fail = true;
    await r.send(conv.id, `final ${big}`);
    const failed = (await repo.listMessages(conv.id)).at(-1)!;
    expect(failed.status).toBe('error');

    current = local;
    await r.retry(conv.id, failed.id);
    let msgs = await repo.listMessages(conv.id);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'event', 'assistant']);
    expect(msgs.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(msgs[7]!.content).toMatch(/earlier messages didn’t fit in this on-device model’s 400-token context/);
    expect(msgs[8]).toMatchObject({ id: failed.id, droppedCount: expect.any(Number) });
    expect(msgs[8]!.droppedCount).toBeGreaterThan(0);

    // Retrying again in the cloud sends everything, so the notice no longer applies.
    fail = false;
    current = cloud;
    await r.retry(conv.id, failed.id);
    msgs = await repo.listMessages(conv.id);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
    expect(msgs.at(-1)).toMatchObject({ id: failed.id, status: 'complete', droppedCount: 0 });
  });
});

describe('deleting a chat while it replies', () => {
  it('stops the reply, drops its queued messages and ends quietly', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    const target = slowWords();
    const r = runner(repo, target, events);
    const first = r.send(conv.id, 'one');
    const second = r.send(conv.id, 'two');
    while (!events.some((e) => e.type === 'delta')) await sleep(1);
    r.cancel(conv.id);
    await repo.deleteConversation(conv.id);
    await Promise.all([first, second]);
    expect(target.requests).toHaveLength(1);
    expect(lastQueued(events)).toEqual([]);
    expect(events.filter((e) => e.type === 'rejected')).toEqual([]);
    expect(await repo.listMessages(conv.id)).toEqual([]);

    // The conversation's queue is usable again (e.g. a chat restored with the same id).
    const again = await repo.createConversation();
    await runner(repo, fakeTarget(async function* () {
      yield { type: 'done', finishReason: 'stop' };
    })).send(again.id, 'still works');
    expect(await repo.listMessages(again.id)).toHaveLength(2);
  });

  it('ends quietly when the chat is deleted while the turn is being prepared', async () => {
    const { repo } = await setup();
    const conv = await repo.createConversation();
    const events: TurnEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const target = fakeTarget(async function* () {
      yield { type: 'done', finishReason: 'stop' };
    });
    const r = new TurnRunner({
      repo,
      resolveTarget: async () => {
        await gate; // e.g. the model is loading
        return { ok: true, target };
      },
      defaultSystemPrompt: () => '',
      generation: () => ({}),
      onEvent: (e) => events.push(e),
    });
    const sent = r.send(conv.id, 'hello');
    await sleep(5);
    await repo.deleteConversation(conv.id);
    release();
    await sent;
    expect(events.filter((e) => e.type === 'rejected' || e.type === 'started')).toEqual([]);
    expect(lastQueued(events)).toEqual([]);
    expect(target.requests).toHaveLength(0);
  });
});
