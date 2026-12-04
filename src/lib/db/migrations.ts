import type { SqlDb } from './types';

/** Append-only. Never edit a shipped migration; add a new one. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE conversations (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    system_prompt TEXT,
    selection TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX conversations_updated ON conversations(updated_at DESC);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'event')),
    content TEXT NOT NULL DEFAULT '',
    reasoning TEXT,
    status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'error', 'stopped', 'interrupted')),
    target TEXT CHECK (target IN ('local', 'cloud')),
    provider_kind TEXT,
    endpoint_id TEXT,
    model TEXT,
    model_label TEXT,
    route_reason TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    priced INTEGER NOT NULL DEFAULT 1,
    finish_reason TEXT,
    error TEXT,
    dropped_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (conversation_id, seq)
  );
  CREATE INDEX messages_conversation_seq ON messages(conversation_id, seq);

  CREATE TABLE usage_events (
    id TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL,
    conversation_id TEXT,
    message_id TEXT,
    target TEXT NOT NULL CHECK (target IN ('local', 'cloud')),
    provider_kind TEXT NOT NULL,
    provider_label TEXT NOT NULL,
    endpoint_id TEXT,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    priced INTEGER NOT NULL DEFAULT 1,
    estimated INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX usage_events_created ON usage_events(created_at);
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDb): Promise<void> {
  // secure_delete zeroes freed cells and pages so deleted messages don't stay readable in app.db.
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
  let version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(`Database is from a newer app version (schema ${version}, app supports ${SCHEMA_VERSION}).`);
  }
  while (version < SCHEMA_VERSION) {
    const sql = MIGRATIONS[version]!;
    const next = version + 1;
    await db.withTransactionAsync(async () => {
      await db.execAsync(sql);
      await db.execAsync(`PRAGMA user_version = ${next}`);
    });
    version = next;
  }
}
