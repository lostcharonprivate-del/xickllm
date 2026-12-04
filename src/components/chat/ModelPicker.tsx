import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsPro } from '@/hooks/data';
import type { ComposerSelection } from '@/lib/chat/types';
import { getLocalModel, LOCAL_MODELS } from '@/lib/local/catalog';
import { isConfigured, isLanEndpoint } from '@/lib/providers/instances';
import { usableEndpoints } from '@/lib/purchases/gates';
import { useEndpoints, type EndpointEntry } from '@/stores/endpoints';
import { useLocalModels } from '@/stores/localModels';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { radius, space, type, useTheme } from '@/theme';

import { Icon } from '../Icon';
import { TargetBadge } from '../TargetBadge';
import { T } from '../ui';

export function selectionLabel(sel: ComposerSelection, endpoints: EndpointEntry[]): string {
  if (sel.mode === 'auto') return 'Auto';
  if (sel.mode === 'local') return getLocalModel(sel.modelId)?.name ?? 'On-device model';
  const e = endpoints.find((x) => x.instanceId === sel.endpointId);
  return e?.models.find((m) => m.id === sel.model)?.label ?? sel.model;
}

function Option({
  title,
  subtitle,
  selected,
  disabled,
  locked,
  badge,
  onPress,
}: {
  title: string;
  subtitle?: string;
  selected: boolean;
  disabled?: boolean;
  locked?: boolean;
  badge?: React.ReactNode;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? c.surfaceAlt : 'transparent', opacity: disabled ? 0.45 : 1 }]}
    >
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T numberOfLines={1} style={{ flexShrink: 1 }}>
            {title}
          </T>
          {badge}
        </View>
        {subtitle ? (
          <T variant="footnote" color="textSecondary" numberOfLines={2} style={{ marginTop: 2 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {locked ? <Icon name="lock.fill" size={15} color={c.textTertiary} /> : selected ? <Icon name="checkmark" size={17} color={c.accent} /> : null}
    </Pressable>
  );
}

export function ModelPicker({
  visible,
  value,
  onChange,
  onClose,
}: {
  visible: boolean;
  value: ComposerSelection;
  onChange: (s: ComposerSelection) => void;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const isPro = useIsPro();
  const endpoints = useEndpoints((s) => s.endpoints);
  const installed = useLocalModels((s) => s.installed);
  const priority = useSettings((s) => s.priority);
  const online = useRuntime((s) => s.online);
  const connected = useRuntime((s) => s.connected);
  const [expanded, setExpanded] = useState<string | null>(value.mode === 'cloud' ? value.endpointId : null);
  const [filter, setFilter] = useState('');

  const usable = useMemo(() => new Set(usableEndpoints(endpoints, isPro).map((e) => e.instanceId)), [endpoints, isPro]);
  const localIds = LOCAL_MODELS.filter((m) => installed[m.id]).map((m) => m.id);

  const pick = (s: ComposerSelection) => {
    onChange(s);
    onClose();
  };
  const goTo = (href: '/models' | '/paywall') => {
    onClose();
    router.push(href);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={styles.header}>
          <T variant="headline">Model</T>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <T color="accent" variant="headline">
              Done
            </T>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}>
          <View style={[styles.group, { backgroundColor: c.surface }]}>
            <Option
              title="Auto"
              subtitle={`${priority === 'quality' ? 'Best cloud model' : 'On device'} by default${isPro ? ', following your routing rules' : ''}. Falls back to on-device when offline.`}
              selected={value.mode === 'auto'}
              onPress={() => pick({ mode: 'auto' })}
            />
          </View>

          <T variant="footnote" color="textSecondary" style={styles.groupTitle}>
            ON THIS DEVICE
          </T>
          <View style={[styles.group, { backgroundColor: c.surface }]}>
            {localIds.length === 0 ? (
              <Option title="Download a model…" subtitle="Runs offline, free, and private." selected={false} onPress={() => goTo('/models')} />
            ) : (
              localIds.map((id) => (
                <Option
                  key={id}
                  title={getLocalModel(id)!.name}
                  badge={<TargetBadge where="device" label="Private" />}
                  selected={value.mode === 'local' && value.modelId === id}
                  onPress={() => pick({ mode: 'local', modelId: id })}
                />
              ))
            )}
          </View>

          <T variant="footnote" color="textSecondary" style={styles.groupTitle}>
            YOUR PROVIDERS
          </T>
          <View style={[styles.group, { backgroundColor: c.surface }]}>
            {endpoints.length === 0 ? (
              <Option title="Add a provider…" subtitle="Use your own API key." selected={false} onPress={() => goTo('/models')} />
            ) : (
              endpoints.map((e) => {
                const lan = isLanEndpoint(e);
                const reachable = lan ? connected : online;
                const locked = !usable.has(e.instanceId);
                const ready = isConfigured(e);
                const isOpen = expanded === e.instanceId;
                const models = e.models.filter((m) => !filter || m.id.toLowerCase().includes(filter.toLowerCase()) || m.label.toLowerCase().includes(filter.toLowerCase()));
                return (
                  <View key={e.instanceId}>
                    <Option
                      title={e.displayName}
                      subtitle={!ready ? 'No key saved' : !reachable ? (lan ? 'Not on a network' : 'Offline') : (e.models.find((m) => m.id === e.model)?.label ?? e.model)}
                      badge={<TargetBadge where={lan ? 'lan' : 'cloud'} />}
                      selected={value.mode === 'cloud' && value.endpointId === e.instanceId}
                      locked={locked}
                      disabled={!locked && (!ready || !reachable)}
                      onPress={() => (locked ? goTo('/paywall') : setExpanded(isOpen ? null : e.instanceId))}
                    />
                    {isOpen ? (
                      <View style={{ paddingLeft: space.lg, paddingBottom: space.sm }}>
                        {e.models.length > 12 ? (
                          <TextInput
                            placeholder="Filter models"
                            placeholderTextColor={c.textTertiary}
                            value={filter}
                            onChangeText={setFilter}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={[type.callout, { color: c.text, backgroundColor: c.surfaceAlt, borderRadius: radius.sm, padding: space.sm, marginRight: space.lg, marginVertical: space.sm }]}
                          />
                        ) : null}
                        {(models.length ? models : [{ id: e.model, label: e.model }]).slice(0, 60).map((m) => (
                          <Option
                            key={m.id}
                            title={m.label}
                            subtitle={m.label !== m.id ? m.id : undefined}
                            selected={value.mode === 'cloud' && value.endpointId === e.instanceId && value.model === m.id}
                            onPress={() => pick({ mode: 'cloud', endpointId: e.instanceId, model: m.id })}
                          />
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: space.lg },
  group: { marginHorizontal: space.lg, borderRadius: radius.md, overflow: 'hidden' },
  groupTitle: { marginTop: space.xl, marginBottom: space.sm, marginHorizontal: space.xl },
  option: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 12, minHeight: 50 },
});
