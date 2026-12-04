/**
 * A small Markdown reader for chat replies: the subset models actually write (headings, lists,
 * quotes, fenced code, tables, rules, emphasis, inline code, links). Pure, so it's unit-tested.
 * Streaming-safe: it runs on every partial reply, so an unterminated fence is code so far and an
 * unclosed marker (a lone ** or `) stays literal text instead of swallowing the rest.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'strike'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] };

export type Block =
  | { type: 'paragraph'; inline: Inline[] }
  | { type: 'heading'; level: number; inline: Inline[] }
  | { type: 'list'; ordered: boolean; items: { depth: number; marker: string; inline: Inline[] }[] }
  | { type: 'quote'; inline: Inline[] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; header: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^(\s*)([-*+])\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const isTableRow = (line: string) => line.includes('|') && line.trim() !== '|';

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let k = 0; k < row.length; k++) {
    if (row[k] === '\\' && row[k + 1] === '|') {
      cell += '|';
      k++;
    } else if (row[k] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += row[k];
  }
  cells.push(cell.trim());
  return cells;
}

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', inline: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    const fence = line.match(FENCE);
    if (fence) {
      flushParagraph();
      const marker = fence[1]!;
      const code: string[] = [];
      i++;
      // An unterminated fence (mid-stream) runs to the end: code so far.
      while (i < lines.length && !lines[i]!.trim().startsWith(marker)) code.push(lines[i++]!);
      blocks.push({ type: 'code', lang: fence[2] ?? '', code: code.join('\n') });
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      flushParagraph();
      blocks.push({ type: 'heading', level: heading[1]!.length, inline: parseInline(heading[2]!) });
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      blocks.push({ type: 'rule' });
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]!)) {
      flushParagraph();
      const header = splitRow(line).map(parseInline);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && isTableRow(lines[i]!)) rows.push(splitRow(lines[i++]!).map(parseInline));
      i--;
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    const quote = line.match(QUOTE);
    if (quote) {
      flushParagraph();
      const body = [quote[1]!];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) body.push(lines[++i]!.match(QUOTE)![1]!);
      blocks.push({ type: 'quote', inline: parseInline(body.join('\n')) });
      continue;
    }

    const item = line.match(BULLET) ?? line.match(ORDERED);
    if (item) {
      flushParagraph();
      const ordered = /\d/.test(item[2]!);
      const items: { depth: number; marker: string; inline: Inline[] }[] = [];
      let j = i;
      while (j < lines.length) {
        const m = lines[j]!.match(BULLET) ?? lines[j]!.match(ORDERED);
        if (m) {
          const depth = Math.floor(m[1]!.replace(/\t/g, '    ').length / 2);
          items.push({ depth, marker: /\d/.test(m[2]!) ? `${m[2]}.` : '•', inline: parseInline(m[3]!) });
          j++;
        } else if (lines[j]!.trim() && /^\s{2,}\S/.test(lines[j]!) && items.length) {
          // A wrapped continuation line belongs to the previous item.
          const last = items[items.length - 1]!;
          last.inline = [...last.inline, { type: 'text', text: ' ' }, ...parseInline(lines[j]!.trim())];
          j++;
        } else break;
      }
      i = j - 1;
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    paragraph.push(line);
  }
  flushParagraph();
  return blocks;
}

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const ESCAPABLE = /[\\`*_~[\]()#|>-]/;
const LINK = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/y;

/**
 * Model output is untrusted, so inline parsing is bounded two ways. Without these limits a reply
 * such as "a" followed by a few thousand "*" recursed once per few characters and rescanned the
 * run at every level: quadratic time, then a stack overflow that took down the chat screen and,
 * through the Chats-list preview, the whole list.
 *  - Nesting: emphasis and links stop nesting past MAX_INLINE_DEPTH; deeper markers stay literal.
 *    Real replies nest two or three levels at most.
 *  - Work: each top-level call gets a scanning budget proportional to its length. Once it is spent,
 *    the rest of the text is kept as literal text, so cost stays linear in the input.
 * Normal Markdown never comes near either limit, so it parses exactly as before.
 */
export const MAX_INLINE_DEPTH = 8;
const BUDGET_BASE = 4_000;
const BUDGET_PER_CHAR = 40;

interface InlineCtx {
  budget: number;
}

/** Inline spans. Unclosed markers stay as literal text, so partial streams never swallow a reply. */
export function parseInline(text: string): Inline[] {
  return parseInlineAt(text, { budget: BUDGET_BASE + BUDGET_PER_CHAR * text.length }, 0);
}

function parseInlineAt(text: string, ctx: InlineCtx, depth: number): Inline[] {
  const out: Inline[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ type: 'text', text: buffer });
    buffer = '';
  };
  const nests = depth < MAX_INLINE_DEPTH;

  let i = 0;
  while (i < text.length) {
    if (ctx.budget <= 0) {
      // Out of budget (hostile input): keep the remainder as literal text.
      buffer += text.slice(i);
      break;
    }
    const ch = text[i]!;

    if (ch === '\\' && i + 1 < text.length && ESCAPABLE.test(text[i + 1]!)) {
      buffer += text[i + 1]!;
      i += 2;
      continue;
    }

    if (ch === '`') {
      let run = i;
      while (text[run] === '`') run++;
      const ticks = text.slice(i, run);
      const end = text.indexOf(ticks, run);
      ctx.budget -= (end < 0 ? text.length : end) - i;
      if (end > 0) {
        flush();
        out.push({ type: 'code', text: text.slice(run, end).replace(/^ (.*) $/, '$1') });
        i = end + ticks.length;
        continue;
      }
    }

    if (ch === '[' && nests) {
      // The link pattern scans to the next "]" and, after "](", to the next ")": charge both.
      const nextBracket = text.indexOf(']', i);
      ctx.budget -= (nextBracket < 0 ? text.length : nextBracket) - i;
      if (nextBracket >= 0 && text[nextBracket + 1] === '(') {
        const paren = text.indexOf(')', nextBracket);
        ctx.budget -= (paren < 0 ? text.length : paren) - nextBracket;
      }
      LINK.lastIndex = i;
      const link = LINK.exec(text);
      if (link) {
        flush();
        const children = parseInlineAt(link[1]!, ctx, depth + 1);
        // Only web and mail links are tappable; anything else stays plain text.
        if (SAFE_LINK.test(link[2]!)) out.push({ type: 'link', href: link[2]!, children });
        else out.push(...children);
        i += link[0].length;
        continue;
      }
    }

    if (nests && (ch === '*' || ch === '_' || ch === '~')) {
      const emphasis = matchDelimited(text, i, ctx, depth);
      if (emphasis) {
        flush();
        out.push(emphasis.node);
        i += emphasis.length;
        continue;
      }
    }

    buffer += ch;
    i++;
  }
  flush();
  return out;
}

const DELIMITERS: { open: string; type: 'strong' | 'em' | 'strike' }[] = [
  { open: '***', type: 'strong' },
  { open: '**', type: 'strong' },
  { open: '__', type: 'strong' },
  { open: '~~', type: 'strike' },
  { open: '*', type: 'em' },
  { open: '_', type: 'em' },
];

/** Emphasis opening at `text[i]`. Offsets returned are relative to `i`, as before. */
function matchDelimited(text: string, i: number, ctx: InlineCtx, depth: number): { node: Inline; length: number } | null {
  for (const { open, type } of DELIMITERS) {
    if (!text.startsWith(open, i)) continue;
    const start = i + open.length;
    // Openers must hug their text ("**bold**", not "2 * 3 * 4"); underscores don't open mid-word.
    if (start >= text.length || /\s/.test(text[start]!)) continue;
    const close = findClose(text, start, open, ctx);
    if (close <= 0) continue;
    if (/\s/.test(text[start + close - 1]!)) continue;
    if (open.startsWith('_') && /\w/.test(text[start + close + open.length] ?? '')) continue;
    const children = parseInlineAt(text.slice(start, start + close), ctx, depth + 1);
    const node: Inline = open === '***' ? { type: 'strong', children: [{ type: 'em', children }] } : { type, children };
    return { node, length: open.length * 2 + close };
  }
  return null;
}

/**
 * Where `marker` closes the span that opens at `start`, relative to `start` (-1: never). Reads the
 * text in place and counts backticks as it goes, so each call is one linear pass, charged to the
 * budget.
 */
function findClose(text: string, start: number, marker: string, ctx: InlineCtx): number {
  let from = start;
  let ticksAt = start; // backticks in text[start, ticksAt) are counted in `ticks`
  let ticks = 0;
  while (from < text.length) {
    if (ctx.budget <= 0) return -1;
    const at = text.indexOf(marker, from);
    ctx.budget -= (at < 0 ? text.length : at) - from + 1;
    if (at < 0) return -1;
    // "**" must not close a single "*" (and vice versa): skip runs of the same character.
    const before = at > start ? text[at - 1] : undefined;
    const after = text[at + marker.length];
    if (marker.length === 1 && (after === marker || before === marker)) {
      from = at + 2;
      continue;
    }
    // In a run like "***", a two-character closer is the run's last characters, so an inner "*"
    // closes first.
    let end = at;
    if (marker.length > 1) while (text[end + marker.length] === marker[0]) end++;
    ctx.budget -= end - at;
    // An odd number of backticks before the closer means it sits inside an inline code span.
    ctx.budget -= end - ticksAt;
    for (; ticksAt < end; ticksAt++) if (text[ticksAt] === '`') ticks++;
    if (ticks % 2 === 1) {
      from = end + marker.length;
      continue;
    }
    return end - start;
  }
  return -1;
}

/** The text a block reads as, for copy and accessibility. */
export function inlineText(nodes: Inline[]): string {
  return nodes.map((n) => (n.type === 'text' || n.type === 'code' ? n.text : inlineText(n.children))).join('');
}

/** A marker whose pair never arrived (a reply cut off mid-stream) is noise in a preview. */
const UNPAIRED = /\*\*|__|~~|`+/g;

/** Inline text with leftover markers dropped from prose; code keeps every character. */
const plainInline = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.text.replace(UNPAIRED, '') : n.type === 'code' ? n.text : plainInline(n.children))).join('');

/**
 * A reply as one line of plain text for previews (the Chats list): Markdown symbols removed,
 * whitespace collapsed, cut at `maxLength` with an ellipsis. Only the start of a long reply is read.
 */
export function markdownPreview(text: string, maxLength = 240): string {
  // Cut at a paragraph break: emphasis and code spans never cross one, so no marker loses its pair.
  const breakAt = text.indexOf('\n\n', maxLength * 4);
  const head = text.slice(0, Math.min(breakAt < 0 ? text.length : breakAt, maxLength * 40));
  const parts = parseMarkdown(head).map((b) => {
    switch (b.type) {
      case 'paragraph':
      case 'heading':
      case 'quote':
        return plainInline(b.inline);
      case 'list':
        return b.items.map((i) => plainInline(i.inline)).join(' ');
      case 'code':
        return b.code;
      case 'table':
        return [b.header, ...b.rows].map((row) => row.map(plainInline).join(' · ')).join(' ');
      case 'rule':
        return '';
    }
  });
  const flat = parts.join(' ').replace(/\s+/g, ' ').trim();
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1).trimEnd()}…` : flat;
}
