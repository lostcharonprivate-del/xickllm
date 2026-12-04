import { describe, expect, it } from 'vitest';

import { buildSharePrompt, htmlToText, MAX_SHARED_CHARS, sharedText } from './content';

describe('htmlToText', () => {
  it('extracts the title and readable text, dropping scripts, styles and chrome', () => {
    const html = `<!doctype html><html><head><title>Big &amp; Small News</title><style>p{color:red}</style>
      <script>track()</script></head><body><nav>Home | About</nav><article>
      <h1>Headline</h1><p>First paragraph with&nbsp;an entity &#8212; and a <a href="#">link</a>.</p>
      <p>Second paragraph.</p>${'<p>filler text for length. </p>'.repeat(40)}</article>
      <footer>© 2026</footer></body></html>`;
    const { title, text } = htmlToText(html);
    expect(title).toBe('Big & Small News');
    expect(text).toContain('Headline');
    expect(text).toContain('First paragraph with an entity — and a link.');
    expect(text).toContain('Second paragraph.');
    expect(text).not.toMatch(/track\(\)|color:red|Home \| About|© 2026/);
    expect(text).not.toMatch(/\n{3,}/);
  });

  it('falls back to the whole body when there is no article element', () => {
    expect(htmlToText('<body><div>Just <b>this</b></div></body>').text).toBe('Just this');
  });

  it('converts adversarial pages in linear time (unclosed tags, comments and blanks must not backtrack)', () => {
    const fixtures = ['<'.repeat(300_000), '<!--'.repeat(100_000), '<a'.repeat(150_000), '<li'.repeat(100_000), `<script>${'<script'.repeat(50_000)}`, `<title>${'<title>'.repeat(50_000)}`, `<main>${'<main>'.repeat(50_000)}`];
    for (const html of fixtures) {
      const started = performance.now();
      htmlToText(html);
      expect(performance.now() - started).toBeLessThan(1000);
    }
    const started = performance.now();
    sharedText(' '.repeat(300_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('turns list items into bullets', () => {
    expect(htmlToText('<ul><li>one</li><li>two</li></ul>').text).toBe('• one\n\n• two');
  });
});

describe('sharedText / buildSharePrompt', () => {
  it('normalises whitespace and marks truncation', () => {
    const c = sharedText('a\r\nb\n\n\n\nc');
    expect(c.text).toBe('a\nb\n\nc');
    expect(c.truncated).toBe(false);
    const long = sharedText('x'.repeat(MAX_SHARED_CHARS + 10));
    expect(long.truncated).toBe(true);
    expect(long.text.length).toBe(MAX_SHARED_CHARS);
  });

  it('builds a delimited prompt with source and a truncation note', () => {
    const p = buildSharePrompt('summarize', { title: 'T', url: 'https://ex.com/a', text: 'body', truncated: true });
    expect(p).toBe('Summarize the following in a short paragraph.\n\nTitle: T\nSource: https://ex.com/a\n\n"""\nbody\n"""\n\n(The content was shortened to fit.)');
  });

  it('uses a custom question verbatim', () => {
    expect(buildSharePrompt({ question: ' Is this legit? ' }, sharedText('offer text'))).toBe('Is this legit?\n\n"""\noffer text\n"""');
  });
});
