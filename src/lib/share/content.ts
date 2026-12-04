/**
 * Turning something shared from another app (text, a link) into a prompt. Pure.
 */

export type ShareAction = 'summarize' | 'keyPoints' | 'explain' | 'translate';

export const SHARE_ACTIONS: { id: ShareAction; label: string }[] = [
  { id: 'summarize', label: 'Summarize' },
  { id: 'keyPoints', label: 'Key points' },
  { id: 'explain', label: 'Explain simply' },
  { id: 'translate', label: 'Translate to English' },
];

const INSTRUCTION: Record<ShareAction, string> = {
  summarize: 'Summarize the following in a short paragraph.',
  keyPoints: 'List the key points of the following as concise bullets.',
  explain: 'Explain the following in simple terms, as if to a smart friend outside the field.',
  translate: 'Translate the following into English. Keep the meaning and tone.',
};

/** Keeps shared content within what a phone-sized local model can take. */
export const MAX_SHARED_CHARS = 12_000;

export interface SharedContent {
  /** Page title or null for plain text. */
  title: string | null;
  url: string | null;
  text: string;
  /** True when `text` was cut to MAX_SHARED_CHARS. */
  truncated: boolean;
}

/** Trailing blanks per line, in one pass (the former /[ \t]+\n/g was retried from every blank in a run). */
function trimBlanksEnd(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
  return end === line.length ? line : line.slice(0, end);
}

export function sharedText(text: string, meta: { title?: string | null; url?: string | null } = {}): SharedContent {
  const clean = text.replace(/\r\n?/g, '\n').split('\n').map(trimBlanksEnd).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = clean.length > MAX_SHARED_CHARS;
  return { title: meta.title ?? null, url: meta.url ?? null, text: truncated ? clean.slice(0, MAX_SHARED_CHARS) : clean, truncated };
}

export function buildSharePrompt(action: ShareAction | { question: string }, c: SharedContent): string {
  const lead = typeof action === 'string' ? INSTRUCTION[action] : action.question.trim();
  const header = [c.title ? `Title: ${c.title}` : null, c.url ? `Source: ${c.url}` : null].filter(Boolean).join('\n');
  const note = c.truncated ? '\n\n(The content was shortened to fit.)' : '';
  return `${lead}\n\n${header ? `${header}\n\n` : ''}"""\n${c.text}\n"""${note}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** ASCII-only lowercase keeps indexes aligned with the original string. */
const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** First `<tag …>…</tag>` at or after `from`, found with indexOf scans: linear even when openers never close. */
function findElement(lower: string, tag: string, from = 0): { open: number; contentStart: number; contentEnd: number } | null {
  for (let i = from; ; i++) {
    const open = lower.indexOf(`<${tag}`, i);
    if (open < 0) return null;
    i = open;
    const next = lower[open + 1 + tag.length];
    if (next !== undefined && next !== '>' && next !== '/' && !/\s/.test(next)) continue;
    const gt = lower.indexOf('>', open + 1 + tag.length);
    if (gt < 0) return null;
    const close = lower.indexOf(`</${tag}>`, gt + 1);
    if (close < 0) return null; // no later opener can close either
    return { open, contentStart: gt + 1, contentEnd: close };
  }
}

/** Removes `open…close` spans (comments, chrome elements with their content); each closer is searched once. */
function stripSpans(html: string, openRe: RegExp, closerFor: (m: RegExpExecArray) => string): string {
  const lower = asciiLower(html);
  const dead = new Set<string>();
  let out = '';
  let pos = 0;
  openRe.lastIndex = 0;
  for (let m = openRe.exec(html); m; m = openRe.exec(html)) {
    const closer = closerFor(m);
    if (dead.has(closer)) continue;
    const close = lower.indexOf(closer, m.index + m[0].length);
    if (close < 0) {
      dead.add(closer);
      continue;
    }
    out += html.slice(pos, m.index) + ' ';
    pos = close + closer.length;
    openRe.lastIndex = pos;
  }
  return out + html.slice(pos);
}

const COMMENT_OPEN = /<!--/g;
const BLOCK_OPEN = /<(script|style|noscript|svg|nav|header|footer|aside|form|template|iframe)\b/gi;

/**
 * Readable text from an HTML page: prefers <article>/<main>, drops scripts, styles, navigation
 * and other chrome, keeps paragraph breaks. Deliberately simple — no DOM on React Native — and
 * linear in the page: a shared page is attacker-controlled, so no step may backtrack over it.
 */
export function htmlToText(html: string): { title: string | null; text: string } {
  const lower = asciiLower(html);
  const t = findElement(lower, 'title');
  const title = t ? decodeEntities(html.slice(t.contentStart, t.contentEnd).replace(/\s+/g, ' ').trim()) || null : null;
  let body = html;
  const article = findElement(lower, 'article');
  const main = findElement(lower, 'main');
  const first = article && main ? (article.open < main.open ? article : main) : (article ?? main);
  if (first && first.contentEnd - first.contentStart > 500) body = html.slice(first.contentStart, first.contentEnd);
  body = stripSpans(body, COMMENT_OPEN, () => '-->');
  body = stripSpans(body, BLOCK_OPEN, (m) => `</${m[1]!.toLowerCase()}>`);
  body = body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote|pre)>/gi, '\n\n')
    .replace(/<li\b[^<>]*>/gi, '• ')
    // `[^<>]` rather than `[^>]`: a tag that never closes is scanned once, not once per earlier `<`.
    .replace(/<\/?(a|b|i|em|strong|span|code|small|sub|sup|mark|abbr|u|s|q|cite|time)\b[^<>]*>/gi, '')
    .replace(/<[^<>]+>/g, ' ');
  const text = decodeEntities(body)
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}
