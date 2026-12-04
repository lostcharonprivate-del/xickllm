import { Fragment, memo, useMemo, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { parseMarkdown, type Block, type Inline } from '@/lib/chat/markdown';
import { radius, space, useTheme, type Palette } from '@/theme';

import { T } from '../ui';

type Colors = Palette;

function renderInline(nodes: Inline[], c: Colors, key = ''): ReactNode {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.type) {
      case 'text':
        return <Fragment key={k}>{n.text}</Fragment>;
      case 'strong':
        return (
          <Text key={k} style={{ fontWeight: '700' }}>
            {renderInline(n.children, c, `${k}.`)}
          </Text>
        );
      case 'em':
        return (
          <Text key={k} style={{ fontStyle: 'italic' }}>
            {renderInline(n.children, c, `${k}.`)}
          </Text>
        );
      case 'strike':
        return (
          <Text key={k} style={{ textDecorationLine: 'line-through' }}>
            {renderInline(n.children, c, `${k}.`)}
          </Text>
        );
      case 'code':
        return (
          <Text key={k} style={{ fontFamily: 'Menlo', fontSize: 15, backgroundColor: c.code }}>
            {n.text}
          </Text>
        );
      case 'link':
        return (
          <Text key={k} accessibilityRole="link" style={{ color: c.accent, textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(n.href)}>
            {renderInline(n.children, c, `${k}.`)}
          </Text>
        );
    }
  });
}

function CodeBlock({ lang, code, c }: { lang: string; code: string; c: Colors }) {
  return (
    <View style={{ backgroundColor: c.code, borderRadius: radius.sm, borderWidth: 1, borderColor: c.separator }}>
      {lang ? (
        <T variant="caption" color="textTertiary" style={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
          {lang}
        </T>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: space.md }}>
        <T variant="mono" selectable>
          {code}
        </T>
      </ScrollView>
    </View>
  );
}

function BlockView({ block, c }: { block: Block; c: Colors }) {
  switch (block.type) {
    case 'paragraph':
      return <T selectable>{renderInline(block.inline, c)}</T>;
    case 'heading':
      return (
        <T variant={block.level === 1 ? 'title' : 'headline'} selectable accessibilityRole="header">
          {renderInline(block.inline, c)}
        </T>
      );
    case 'list':
      return (
        <View style={{ gap: 4 }}>
          {block.items.map((item, i) => (
            <View key={i} style={{ flexDirection: 'row', paddingLeft: item.depth * space.lg }}>
              <T style={{ minWidth: block.ordered ? 24 : 16 }}>{item.depth > 0 && item.marker === '•' ? '◦' : item.marker}</T>
              <T selectable style={{ flex: 1 }}>
                {renderInline(item.inline, c)}
              </T>
            </View>
          ))}
        </View>
      );
    case 'quote':
      return (
        <View style={{ borderLeftWidth: 3, borderLeftColor: c.separator, paddingLeft: space.md }}>
          <T selectable color="textSecondary">
            {renderInline(block.inline, c)}
          </T>
        </View>
      );
    case 'code':
      return <CodeBlock lang={block.lang} code={block.code} c={c} />;
    case 'table':
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: c.separator, borderRadius: radius.sm, overflow: 'hidden' }}>
            {[block.header, ...block.rows].map((row, r) => (
              <View key={r} style={{ flexDirection: 'row', backgroundColor: r === 0 ? c.surfaceAlt : 'transparent' }}>
                {row.map((cell, i) => (
                  <View
                    key={i}
                    style={{ minWidth: 88, maxWidth: 220, padding: space.sm, borderTopWidth: r === 0 ? 0 : StyleSheet.hairlineWidth, borderLeftWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: c.separator }}
                  >
                    <T variant="callout" selectable style={r === 0 ? { fontWeight: '600' } : undefined}>
                      {renderInline(cell, c)}
                    </T>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    case 'rule':
      return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.separator, marginVertical: space.xs }} />;
  }
}

/** Model output is untrusted: if parsing ever fails, show the reply as plain text, not a crash. */
function safeParse(text: string): Block[] {
  try {
    return parseMarkdown(text);
  } catch {
    return [{ type: 'paragraph', inline: [{ type: 'text', text }] }];
  }
}

/**
 * Replies render their Markdown (the default system prompt asks for it): headings, lists, quotes,
 * tables, emphasis, inline code, links, and fenced code as horizontally scrollable monospace. An
 * unterminated fence (mid-stream) renders as code so far. The user's own messages show exactly
 * what they typed.
 */
export const RichText = memo(function RichText({ text, color }: { text: string; color?: 'text' | 'onUserBubble' }) {
  const { c } = useTheme();
  const blocks = useMemo(() => (color === 'onUserBubble' ? [] : safeParse(text)), [text, color]);
  if (color === 'onUserBubble') {
    return (
      <T selectable color={color}>
        {text}
      </T>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} c={c} />
      ))}
    </View>
  );
});
