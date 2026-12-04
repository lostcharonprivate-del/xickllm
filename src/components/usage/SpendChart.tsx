import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatTokens } from '@/lib/chat/tokens';
import type { UsageBucket } from '@/lib/usage/aggregate';
import { formatUSD } from '@/lib/usage/pricing';
import { space, useTheme } from '@/theme';

import { T } from '../ui';

const HEIGHT = 140;
const MAX_BAR = 24;
const GAP = 2;

/**
 * Single-series column chart built from Views: thin columns (≤ 24 px), 4 px rounded caps with a
 * square base on one baseline, 2 px gaps, recessive axis, the peak labelled directly, and
 * tap-to-inspect in place of hover. Text stays in text ink; only the marks carry color.
 */
export function SpendChart({ buckets, title }: { buckets: UsageBucket[]; title: string }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  // Keyed by the bucket's start, not its index, so changing the range can't leave a selection
  // that dims every bar while inspecting none.
  const [selectedStart, setSelectedStart] = useState<number | null>(null);
  const found = selectedStart === null ? -1 : buckets.findIndex((b) => b.start === selectedStart);
  const selected = found >= 0 ? found : null;
  const max = Math.max(...buckets.map((b) => b.costUSD), 0);
  const peakIndex = max > 0 ? buckets.findIndex((b) => b.costUSD === max) : -1;
  const slot = buckets.length > 0 ? width / buckets.length : 0;
  const barWidth = Math.max(2, Math.min(MAX_BAR, slot - GAP));
  const inspect = selected !== null ? buckets[selected] : null;
  const summary =
    max > 0
      ? `${title}. Highest: ${buckets[peakIndex]?.label} at ${formatUSD(max)}.`
      : `${title}. No spend in this period.`;

  return (
    <View>
      <View style={{ height: 22, justifyContent: 'center' }}>
        <T variant="footnote" color="textSecondary">
          {inspect ? `${inspect.label} · ${formatUSD(inspect.costUSD)} · ${formatTokens(inspect.tokens)} tokens` : max > 0 ? `Peak ${formatUSD(max)}` : 'No cloud spend yet'}
        </T>
      </View>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: HEIGHT, flexDirection: 'row', alignItems: 'flex-end', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.textTertiary }}
      >
        {buckets.map((b, i) => {
          const h = max > 0 ? Math.max(b.costUSD > 0 ? 2 : 0, (b.costUSD / max) * (HEIGHT - 8)) : 0;
          const dim = selected !== null && selected !== i;
          return (
            <Pressable
              key={b.start}
              onPress={() => setSelectedStart(selected === i ? null : b.start)}
              // Hit target is the whole slot, taller than the mark.
              style={{ width: slot, height: HEIGHT, alignItems: 'center', justifyContent: 'flex-end' }}
              accessibilityLabel={`${b.label}: ${formatUSD(b.costUSD)}`}
            >
              <View
                style={{
                  width: barWidth,
                  height: h,
                  backgroundColor: c.cloud,
                  opacity: dim ? 0.35 : 1,
                  borderTopLeftRadius: Math.min(4, barWidth / 2),
                  borderTopRightRadius: Math.min(4, barWidth / 2),
                }}
              />
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        {[0, Math.floor((buckets.length - 1) / 2), buckets.length - 1].map((i, k) => (
          <T key={k} variant="caption" color="textTertiary">
            {buckets[i]?.label ?? ''}
          </T>
        ))}
      </View>
    </View>
  );
}

/** Ranked horizontal bars; value text in ink at the bar tip. */
export function RankedBars({ rows }: { rows: { label: string; value: number; display: string; color: string; sub?: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <View style={{ gap: space.md }}>
      {rows.map((r) => (
        <View key={r.label} accessible accessibilityLabel={`${r.label}: ${r.display}${r.sub ? `, ${r.sub}` : ''}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T variant="callout" numberOfLines={1} style={{ flex: 1 }}>
              {r.label}
            </T>
            <T variant="callout" style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {r.display}
            </T>
          </View>
          <View style={{ height: 8, marginTop: 4, flexDirection: 'row' }}>
            <View style={{ width: `${max > 0 ? Math.max(1, (r.value / max) * 100) : 0}%`, backgroundColor: r.color, borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
          </View>
          {r.sub ? (
            <T variant="caption" color="textTertiary" style={{ marginTop: 2 }}>
              {r.sub}
            </T>
          ) : null}
        </View>
      ))}
    </View>
  );
}
