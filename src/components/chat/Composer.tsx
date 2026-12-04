import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ComposerSelection } from '@/lib/chat/types';
import { useEndpoints } from '@/stores/endpoints';
import { radius, space, type, useTheme } from '@/theme';

import { Icon } from '../Icon';
import { TargetBadge, type Where } from '../TargetBadge';
import { T } from '../ui';

import { selectionLabel } from './ModelPicker';

export function Composer({
  selection,
  where,
  busy,
  queued,
  restore,
  onOpenPicker,
  onSend,
  onStop,
}: {
  selection: ComposerSelection;
  /** Where the next turn will run, when known (manual picks). Auto shows its own chip. */
  where: Where | null;
  busy: boolean;
  queued: string[];
  /** A message that wasn't sent (e.g. consent declined), put back so nothing typed is lost. */
  restore: { text: string; at: number } | null;
  onOpenPicker: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const endpoints = useEndpoints((s) => s.endpoints);
  const [text, setText] = useState('');
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  // With the keyboard up the home indicator is covered, so its inset would only leave a gap.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true));
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  // Adjust state while rendering when a new rejection arrives (no effect round-trip).
  if (restore && restore.at !== restoredAt) {
    setRestoredAt(restore.at);
    if (!text && restore.text) setText(restore.text);
  }

  const send = () => {
    const t = text.trim();
    if (!t) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setText('');
    onSend(t);
  };

  return (
    <View style={[styles.wrap, { backgroundColor: c.bg, borderTopColor: c.separator, paddingBottom: keyboard ? space.sm : Math.max(insets.bottom, space.sm) }]}>
      {queued.length > 0 ? (
        <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
          {queued.map((q, i) => (
            <T key={i} variant="footnote" color="textSecondary" numberOfLines={1}>
              {i === 0 && !busy ? 'Preparing' : 'Queued'}: {q}
            </T>
          ))}
        </View>
      ) : null}
      <Pressable
        onPress={onOpenPicker}
        accessibilityRole="button"
        accessibilityLabel={`Model: ${selectionLabel(selection, endpoints)}. Change model`}
        style={[styles.chip, { backgroundColor: c.surface }]}
      >
        {where ? <TargetBadge where={where} /> : <Icon name="sparkles" size={13} color={c.accent} />}
        <T variant="footnote" numberOfLines={1} style={{ marginLeft: 6, flexShrink: 1, fontWeight: '600' }}>
          {selectionLabel(selection, endpoints)}
        </T>
        <Icon name="chevron.down" size={10} color={c.textSecondary} style={{ marginLeft: 4 }} />
      </Pressable>
      <View style={[styles.inputRow, { backgroundColor: c.surface, borderColor: c.separator }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Message"
          placeholderTextColor={c.textTertiary}
          multiline
          style={[type.body, { flex: 1, color: c.text, maxHeight: 140, paddingTop: 8, paddingBottom: 8 }]}
          accessibilityLabel="Message"
        />
        {busy && !text.trim() ? (
          <Pressable onPress={onStop} accessibilityRole="button" accessibilityLabel="Stop reply" style={[styles.send, { backgroundColor: c.text }]}>
            <Icon name="stop.fill" size={14} color={c.bg} />
          </Pressable>
        ) : (
          <Pressable
            onPress={send}
            disabled={!text.trim()}
            accessibilityRole="button"
            accessibilityState={{ disabled: !text.trim() }}
            accessibilityLabel={busy ? 'Queue message' : 'Send'}
            style={[styles.send, { backgroundColor: text.trim() ? c.accent : c.surfaceAlt }]}
          >
            <Icon name="arrow.up" size={16} color={text.trim() ? c.onAccent : c.textTertiary} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm, paddingHorizontal: space.md },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    marginBottom: space.sm,
    maxWidth: '80%',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: space.lg,
    paddingRight: 5,
    paddingVertical: 5,
  },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginLeft: space.sm },
});
