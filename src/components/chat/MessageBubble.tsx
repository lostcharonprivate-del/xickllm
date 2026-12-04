import { memo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import type { ChatMessage } from '@/lib/chat/types';
import { formatTokens } from '@/lib/chat/tokens';
import { formatUSD } from '@/lib/usage/pricing';
import type { LiveStream } from '@/stores/runtime';
import { radius, space, useTheme } from '@/theme';

import { Icon } from '../Icon';
import { TargetBadge, whereOf } from '../TargetBadge';
import { Button, T } from '../ui';

import { RichText } from './RichText';

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      onPress={() => setOpen((o) => !o)}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      style={{ borderLeftWidth: 2, borderLeftColor: c.separator, paddingLeft: space.md, marginBottom: space.sm }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="brain" size={14} color={c.textTertiary} />
        <T variant="footnote" color="textTertiary">
          {live ? 'Thinking…' : 'Thought process'}
        </T>
        <Icon name="chevron.down" size={10} color={c.textTertiary} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </View>
      {open ? (
        <T variant="footnote" color="textSecondary" selectable style={{ marginTop: 4 }}>
          {text}
        </T>
      ) : null}
    </Pressable>
  );
}

function Meta({ m }: { m: ChatMessage }) {
  const { c } = useTheme();
  const [showWhy, setShowWhy] = useState(false);
  const where = whereOf(m);
  const tokens = m.inputTokens != null && m.outputTokens != null ? `${formatTokens(m.inputTokens)} in · ${formatTokens(m.outputTokens)} out` : null;
  const cost = where === 'cloud' && m.status === 'complete' ? (m.priced ? formatUSD(m.costUSD ?? 0) : 'price not set') : null;
  return (
    <Pressable onPress={() => setShowWhy((s) => !s)} style={{ marginTop: space.sm }} accessibilityHint="Shows why this model was used">
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <TargetBadge where={where} />
        <T variant="caption" color="textTertiary">
          {[m.modelLabel, cost, tokens].filter(Boolean).join(' · ')}
        </T>
        {m.droppedCount > 0 ? <Icon name="exclamationmark.triangle.fill" size={11} color={c.warning} /> : null}
      </View>
      {showWhy && m.routeReason ? (
        <T variant="caption" color="textSecondary" style={{ marginTop: 4 }}>
          {m.routeReason}
          {m.durationMs ? ` · ${(m.durationMs / 1000).toFixed(1)} s` : ''}
          {m.finishReason === 'length' ? ' · stopped at the length limit' : ''}
        </T>
      ) : null}
    </Pressable>
  );
}

export const MessageBubble = memo(function MessageBubble({
  m,
  live,
  onRetry,
}: {
  m: ChatMessage;
  live?: LiveStream;
  onRetry?: (m: ChatMessage) => void;
}) {
  const { c } = useTheme();

  if (m.role === 'event') {
    return (
      <View
        style={{ flexDirection: 'row', marginHorizontal: space.lg, marginVertical: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: `${c.warning}14` }}
        accessibilityRole="alert"
      >
        <Icon name="info.circle" size={16} color={c.warning} style={{ marginRight: space.sm, marginTop: 1 }} />
        <T variant="footnote" style={{ flex: 1 }}>
          {m.content}
        </T>
      </View>
    );
  }

  if (m.role === 'user') {
    return (
      <View style={{ alignItems: 'flex-end', paddingHorizontal: space.lg, marginVertical: space.xs }}>
        <View style={{ maxWidth: '85%', backgroundColor: c.userBubble, borderRadius: radius.lg, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10 }}>
          <RichText text={m.content} color="onUserBubble" />
        </View>
      </View>
    );
  }

  const streaming = m.status === 'streaming';
  const text = streaming ? (live?.text ?? m.content) : m.content;
  const reasoning = streaming ? (live?.reasoning ?? m.reasoning ?? '') : (m.reasoning ?? '');
  const failed = m.status === 'error' || m.status === 'stopped' || m.status === 'interrupted';

  return (
    <View style={{ paddingHorizontal: space.lg, marginVertical: space.sm }}>
      {reasoning ? <Reasoning text={reasoning} live={streaming && !text} /> : null}
      {text ? <RichText text={text} /> : null}
      {streaming && !text && !reasoning ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <ActivityIndicator size="small" />
          <T variant="footnote" color="textSecondary">
            {live?.onDevice ? 'Running on this device…' : `Waiting for ${live?.providerLabel ?? 'the model'}…`}
          </T>
        </View>
      ) : null}
      {streaming ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm }}>
          <TargetBadge where={whereOf(m)} />
          <T variant="caption" color="textTertiary">
            {m.modelLabel}
            {live?.tokensPerSecond ? ` · ${live.tokensPerSecond.toFixed(1)} tok/s` : ''}
          </T>
        </View>
      ) : null}
      {streaming && live?.throttled ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm }}>
          <Icon name="thermometer.medium" size={14} color={c.warning} />
          <T variant="footnote" color="warning" style={{ flex: 1 }}>
            Your device is warm, so generation has slowed. It’s still working.
          </T>
        </View>
      ) : null}
      {failed ? (
        <View style={{ marginTop: space.sm, gap: space.sm }}>
          <T variant="footnote" color={m.status === 'error' ? 'danger' : 'textSecondary'}>
            {m.error ?? (m.status === 'stopped' ? 'Stopped.' : 'This reply didn’t finish.')}
          </T>
          {onRetry ? <Button kind="secondary" title="Retry" icon="arrow.clockwise" onPress={() => onRetry(m)} style={{ alignSelf: 'flex-start', minHeight: 36 }} /> : null}
        </View>
      ) : null}
      {!streaming && m.modelLabel ? <Meta m={m} /> : null}
    </View>
  );
});
