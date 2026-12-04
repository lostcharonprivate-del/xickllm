import { describe, expect, it } from 'vitest';

import { inlineText, MAX_INLINE_DEPTH, markdownPreview, parseInline, parseMarkdown, type Block, type Inline } from './markdown';

const text = (t: string) => ({ type: 'text', text: t });

describe('parseInline', () => {
  it('reads emphasis, strike, inline code and links', () => {
    expect(parseInline('Here is **bold**, *italic*, ~~gone~~, `code` and a [link](https://example.com).')).toEqual([
      text('Here is '),
      { type: 'strong', children: [text('bold')] },
      text(', '),
      { type: 'em', children: [text('italic')] },
      text(', '),
      { type: 'strike', children: [text('gone')] },
      text(', '),
      { type: 'code', text: 'code' },
      text(' and a '),
      { type: 'link', href: 'https://example.com', children: [text('link')] },
      text('.'),
    ]);
  });

  it('nests emphasis', () => {
    expect(parseInline('**bold and *italic***')).toEqual([
      { type: 'strong', children: [text('bold and '), { type: 'em', children: [text('italic')] }] },
    ]);
    expect(parseInline('***both***')).toEqual([{ type: 'strong', children: [{ type: 'em', children: [text('both')] }] }]);
  });

  it('keeps unclosed markers literal, as mid-stream text has them', () => {
    expect(parseInline('this is **still streaming')).toEqual([text('this is **still streaming')]);
    expect(parseInline('half a `code span')).toEqual([text('half a `code span')]);
    expect(parseInline('[partial link](https://exa')).toEqual([text('[partial link](https://exa')]);
  });

  it('leaves arithmetic and snake_case alone', () => {
    expect(parseInline('2 * 3 * 4 = 24')).toEqual([text('2 * 3 * 4 = 24')]);
    expect(parseInline('use my_var_name here')).toEqual([text('use my_var_name here')]);
  });

  it('only links web and mail addresses', () => {
    const unsafe = parseInline('[run](javascript:void)');
    expect(unsafe.some((n) => n.type === 'link')).toBe(false);
    expect(inlineText(unsafe)).toBe('run');
    expect(parseInline('[mail](mailto:a@b.co)')).toEqual([{ type: 'link', href: 'mailto:a@b.co', children: [text('mail')] }]);
  });

  it('honours backslash escapes and code spans that contain markers', () => {
    expect(parseInline('\\*not italic\\*')).toEqual([text('*not italic*')]);
    expect(parseInline('`**raw**`')).toEqual([{ type: 'code', text: '**raw**' }]);
  });
});

describe('parseMarkdown', () => {
  it('turns a typical reply into blocks', () => {
    const blocks = parseMarkdown(
      [
        '# Heading one',
        '',
        'Here is **bold**.',
        '',
        '- First item',
        '- Second item with a longer line',
        '  - Nested item',
        '',
        '1. Numbered',
        '2. List',
        '',
        '```ts',
        'const a = 1;',
        '```',
        '',
        '| Model | Where |',
        '| --- | --- |',
        '| LFM2.5 | Device |',
        '',
        '> A quote',
        '',
        '---',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'code', 'table', 'quote', 'rule']);
    const [heading, , bullets, numbers, code, table] = blocks as [
      Extract<Block, { type: 'heading' }>,
      Block,
      Extract<Block, { type: 'list' }>,
      Extract<Block, { type: 'list' }>,
      Extract<Block, { type: 'code' }>,
      Extract<Block, { type: 'table' }>,
    ];
    expect(heading).toMatchObject({ level: 1, inline: [text('Heading one')] });
    expect(bullets.items.map((i) => [i.depth, i.marker, inlineText(i.inline)])).toEqual([
      [0, '•', 'First item'],
      [0, '•', 'Second item with a longer line'],
      [1, '•', 'Nested item'],
    ]);
    expect(numbers).toMatchObject({ ordered: true });
    expect(numbers.items.map((i) => i.marker)).toEqual(['1.', '2.']);
    expect(code).toEqual({ type: 'code', lang: 'ts', code: 'const a = 1;' });
    expect(table.header.map(inlineText)).toEqual(['Model', 'Where']);
    expect(table.rows.map((r) => r.map(inlineText))).toEqual([['LFM2.5', 'Device']]);
  });

  it('renders an unterminated fence as code so far', () => {
    expect(parseMarkdown('Look:\n```py\nprint(1)\nprint(')).toEqual([
      { type: 'paragraph', inline: [text('Look:')] },
      { type: 'code', lang: 'py', code: 'print(1)\nprint(' },
    ]);
  });

  it('keeps line breaks inside a paragraph', () => {
    expect(parseMarkdown('line one\nline two')).toEqual([{ type: 'paragraph', inline: [text('line one\nline two')] }]);
  });

  it('does not mistake a lone pipe or a dash line under text for a table', () => {
    expect(parseMarkdown('a | b').map((b) => b.type)).toEqual(['paragraph']);
    expect(parseMarkdown('Total\n---').map((b) => b.type)).toEqual(['paragraph', 'rule']);
  });

  it('handles CRLF line endings', () => {
    expect(parseMarkdown('# Title\r\n\r\nBody').map((b) => b.type)).toEqual(['heading', 'paragraph']);
  });
});

describe('markdownPreview', () => {
  it('reads a formatted reply as one line of plain text', () => {
    const reply = [
      '# Heading one',
      '',
      'Here is **bold**, *italic*, `inline code` and a [link](https://example.com).',
      '',
      '- First item',
      '  - Nested item',
      '',
      '> A quote',
      '',
      '---',
      '',
      '| Model | Where |',
      '| --- | --- |',
      '| LFM2.5 | Device |',
    ].join('\n');
    expect(markdownPreview(reply)).toBe(
      'Heading one Here is bold, italic, inline code and a link. First item Nested item A quote Model · Where LFM2.5 · Device',
    );
  });

  it('keeps the text of code blocks, including an unterminated one mid-stream', () => {
    expect(markdownPreview('Try:\n```ts\nconst a = 1;\nconst b')).toBe('Try: const a = 1; const b');
  });

  it('cuts long replies with an ellipsis', () => {
    const preview = markdownPreview(`**${'word '.repeat(100).trim()}**`, 40);
    expect(preview).toHaveLength(40);
    expect(preview.endsWith('…')).toBe(true);
    expect(preview).not.toContain('*');
  });

  it('drops markers whose pair never arrived', () => {
    expect(markdownPreview('Half a **bold reply that was cut')).toBe('Half a bold reply that was cut');
  });

  it('keeps code exactly, markers and all', () => {
    expect(markdownPreview('Override `__init__` like this:\n```py\ndef __init__(self):\n```')).toBe('Override __init__ like this: def __init__(self):');
  });

  it('leaves plain text alone', () => {
    expect(markdownPreview('Just a sentence, 2 * 3 * 4 = 24.')).toBe('Just a sentence, 2 * 3 * 4 = 24.');
  });
});

describe('hostile replies (model output is untrusted)', () => {
  // A line of "a" plus a long marker run used to recurse once per few characters and rescan the
  // run at every level: quadratic time, then a stack overflow in the chat and the Chats list.
  const runs = ['*', '_', '~'].map((m) => 'a' + m.repeat(30_000));
  const depthOf = (nodes: Inline[]): number =>
    nodes.reduce((max, n) => Math.max(max, 'children' in n ? 1 + depthOf(n.children) : 1), 0);

  it('parses long marker runs quickly, without throwing', () => {
    for (const reply of runs) {
      const started = performance.now();
      const blocks = parseMarkdown(reply);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(blocks).toHaveLength(1);
    }
  });

  it('keeps the Chats-list preview working on them', () => {
    for (const reply of runs) {
      const started = performance.now();
      expect(() => markdownPreview(reply)).not.toThrow();
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });

  it('caps emphasis nesting, so walking the tree stays shallow', () => {
    for (const reply of runs) {
      const [block] = parseMarkdown(reply) as [Extract<Block, { type: 'paragraph' }>];
      expect(depthOf(block.inline)).toBeLessThanOrEqual(2 * MAX_INLINE_DEPTH + 2);
      expect(() => inlineText(block.inline)).not.toThrow();
    }
    const deep = '***'.repeat(5_000) + 'x' + '***'.repeat(5_000);
    expect(depthOf(parseInline(deep))).toBeLessThanOrEqual(2 * MAX_INLINE_DEPTH + 2);
  });

  it('stays linear on long text and on many unclosed openers', () => {
    const cases = ['word '.repeat(50_000), '**a '.repeat(60_000), '*a '.repeat(60_000), '['.repeat(100_000) + 'a](x', 'a' + '`'.repeat(100_000), '_a'.repeat(60_000)];
    for (const reply of cases) {
      const started = performance.now();
      parseMarkdown(reply);
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });

  it('keeps all of the text when a hostile run is cut short', () => {
    const reply = 'a' + '*'.repeat(30_000);
    expect(inlineText(parseInline(reply)).length).toBeGreaterThan(0);
    expect(markdownPreview(reply).length).toBeLessThanOrEqual(240);
  });

  it('still parses ordinary nesting exactly as before', () => {
    expect(parseInline('***both*** and **bold _italic_ [link](https://e.com)**')).toEqual([
      { type: 'strong', children: [{ type: 'em', children: [text('both')] }] },
      text(' and '),
      {
        type: 'strong',
        children: [text('bold '), { type: 'em', children: [text('italic')] }, text(' '), { type: 'link', href: 'https://e.com', children: [text('link')] }],
      },
    ]);
  });
});
