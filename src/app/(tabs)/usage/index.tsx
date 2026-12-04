import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/Icon';
import { RankedBars, SpendChart } from '@/components/usage/SpendChart';
import { Banner, Button, EmptyState, Row, Screen, Section, Segmented, T } from '@/components/ui';
import { useIsPro } from '@/hooks/data';
import { useProGate } from '@/hooks/useProGate';
import { formatTokens } from '@/lib/chat/tokens';
import { getRepo } from '@/lib/db/client';
import { summarizeUsage, type UsageRange, type UsageSummary } from '@/lib/usage/aggregate';
import { formatUSD, PRICING_AS_OF } from '@/lib/usage/pricing';
import { useRuntime } from '@/stores/runtime';
import { radius, space, useTheme } from '@/theme';

const DAY = 24 * 60 * 60 * 1000;

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: c.surface, borderRadius: radius.md, padding: space.md }} accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}>
      <T variant="footnote" color="textSecondary">
        {label}
      </T>
      <T variant="title" style={{ marginTop: 2, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
        {value}
      </T>
      {sub ? (
        <T variant="caption" color="textTertiary" numberOfLines={1}>
          {sub}
        </T>
      ) : null}
    </View>
  );
}

export default function UsageScreen() {
  const { c } = useTheme();
  const isPro = useIsPro();
  const gate = useProGate();
  const listRevision = useRuntime((s) => s.listRevision);
  const [range, setRange] = useState<UsageRange>('week');
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [showTable, setShowTable] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!isPro) return;
      let cancelled = false;
      void (async () => {
        const rows = await (await getRepo()).listUsage(Date.now() - 31 * DAY);
        if (!cancelled) setSummary(summarizeUsage(rows, range, Date.now()));
      })();
      return () => {
        cancelled = true;
      };
      // listRevision isn't read: it's the trigger to reload after new turns are recorded.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPro, range, listRevision]),
  );

  if (!isPro) {
    return (
      <>
        <Stack.Screen options={{ title: 'Usage' }} />
        <Screen>
          <EmptyState
            icon="chart.bar"
            title="See where your API spend goes"
            body="Spend by provider, model and day, calculated on this device from each provider’s published prices. Nothing about your usage ever leaves your phone."
            action={<Button title="Unlock with Pro" onPress={() => void gate()} />}
          />
        </Screen>
      </>
    );
  }

  const s = summary;
  return (
    <>
      <Stack.Screen options={{ title: 'Usage' }} />
      <Screen>
        <View style={{ marginHorizontal: space.lg, marginTop: space.md }}>
          <Segmented
            options={[
              { value: 'day', label: '24 hours' },
              { value: 'week', label: '7 days' },
              { value: 'month', label: '30 days' },
            ]}
            value={range}
            onChange={setRange}
          />
        </View>
        {s && s.cloudTurns + s.localTurns === 0 ? (
          <EmptyState icon="chart.bar" title="No usage in this period" body="Send a few messages and they’ll show up here." />
        ) : s ? (
          <>
            <View style={{ flexDirection: 'row', gap: space.sm, marginHorizontal: space.lg, marginTop: space.lg }}>
              <Tile label="Cloud spend" value={formatUSD(s.totalCostUSD)} sub={s.unpricedModels.length ? 'some models unpriced' : undefined} />
              <Tile label="Tokens" value={formatTokens(s.totalTokens)} />
              <Tile label="Replies" value={String(s.cloudTurns + s.localTurns)} sub={`${s.localTurns} on device`} />
            </View>

            {s.unpricedModels.length ? (
              <Banner
                icon="exclamationmark.triangle.fill"
                tone="warning"
                title="Some models have no price"
                body={`${s.unpricedModels.join(', ')}. Their tokens are counted but not their cost; set a price on the provider’s page.`}
              />
            ) : null}

            <View style={{ marginHorizontal: space.lg, marginTop: space.xl, backgroundColor: c.surface, borderRadius: radius.md, padding: space.lg }}>
              <T variant="headline">Cloud spend per {range === 'day' ? 'hour' : 'day'}</T>
              <View style={{ marginTop: space.sm }}>
                <SpendChart buckets={s.buckets} title={`Cloud spend per ${range === 'day' ? 'hour' : 'day'}`} />
              </View>
              <Row label={showTable ? 'Hide table' : 'Show as table'} onPress={() => setShowTable((v) => !v)} />
              {showTable
                ? s.buckets
                    .filter((b) => b.costUSD > 0 || b.tokens > 0)
                    .map((b) => <Row key={b.start} label={b.label} detail={`${formatUSD(b.costUSD)} · ${formatTokens(b.tokens)}`} />)
                : null}
            </View>

            <View style={{ marginHorizontal: space.lg, marginTop: space.xl, backgroundColor: c.surface, borderRadius: radius.md, padding: space.lg }}>
              <T variant="headline" style={{ marginBottom: space.md }}>
                By provider
              </T>
              <RankedBars
                rows={s.byProvider.map((p) => ({
                  label: p.label,
                  value: p.costUSD > 0 ? p.costUSD : 0,
                  display: p.target === 'local' ? 'Free' : formatUSD(p.costUSD),
                  color: p.target === 'cloud' ? c.cloud : p.label === 'On device' ? c.local : c.lan,
                  sub: `${p.turns} ${p.turns === 1 ? 'reply' : 'replies'} · ${formatTokens(p.tokens)} tokens`,
                }))}
              />
            </View>

            <Section title="By model">
              {s.byModel.map((m) => (
                <Row key={`${m.label}:${m.model}`} label={m.model} subtitle={`${m.label} · ${m.turns} replies · ${formatTokens(m.tokens)} tokens`} detail={formatUSD(m.costUSD)} />
              ))}
            </Section>

            <View style={{ flexDirection: 'row', marginHorizontal: space.xl, marginTop: space.lg, gap: space.sm }}>
              <Icon name="lock.shield" size={14} color={c.textTertiary} />
              <T variant="footnote" color="textTertiary" style={{ flex: 1 }}>
                Estimates from provider-reported token counts and published prices (as of {PRICING_AS_OF}). Your provider’s invoice is authoritative. Computed on this device; nothing is sent anywhere.
              </T>
            </View>
          </>
        ) : null}
      </Screen>
    </>
  );
}
