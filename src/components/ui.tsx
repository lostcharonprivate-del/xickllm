import type { SFSymbol } from 'expo-symbols';
import { Children, isValidElement, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type AccessibilityRole,
  type ScrollViewProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { radius, space, type, useTheme, type Palette } from '@/theme';

import { Icon } from './Icon';

export function Screen({ children, ...props }: ScrollViewProps & { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      // Keeps fields and the buttons under them reachable above the keyboard.
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ paddingBottom: space.xxl * 2 }}
      {...props}
    >
      {children}
    </ScrollView>
  );
}

export function T({
  children,
  variant = 'body',
  color,
  style,
  numberOfLines,
  selectable,
  accessibilityRole,
}: {
  children: ReactNode;
  variant?: keyof typeof type;
  color?: keyof Palette;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
  accessibilityRole?: AccessibilityRole;
}) {
  const { c } = useTheme();
  return (
    <Text
      style={[type[variant], { color: c[color ?? 'text'] }, style]}
      numberOfLines={numberOfLines}
      selectable={selectable}
      accessibilityRole={accessibilityRole}
    >
      {children}
    </Text>
  );
}

/** Inset grouped section, iOS Settings style. */
export function Section({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  const { c } = useTheme();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View style={{ marginTop: space.xl, marginHorizontal: space.lg }}>
      {title ? (
        <T variant="footnote" color="textSecondary" style={{ textTransform: 'uppercase', marginBottom: space.sm, marginLeft: space.lg }}>
          {title}
        </T>
      ) : null}
      <View style={{ backgroundColor: c.surface, borderRadius: radius.md, overflow: 'hidden' }}>
        {rows.map((row, i) => (
          <View key={i}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.separator, marginLeft: space.lg }} /> : null}
            {row}
          </View>
        ))}
      </View>
      {footer ? (
        typeof footer === 'string' ? (
          <T variant="footnote" color="textSecondary" style={{ marginTop: space.sm, marginHorizontal: space.lg }}>
            {footer}
          </T>
        ) : (
          footer
        )
      ) : null}
    </View>
  );
}

export function Row({
  label,
  detail,
  subtitle,
  icon,
  iconColor,
  onPress,
  chevron,
  destructive,
  right,
  disabled,
}: {
  label: string;
  detail?: string;
  subtitle?: string;
  icon?: SFSymbol;
  iconColor?: string;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  right?: ReactNode;
  disabled?: boolean;
}) {
  const { c } = useTheme();
  const content = (
    <View style={[styles.row, { opacity: disabled ? 0.45 : 1 }]}>
      {icon ? <Icon name={icon} color={iconColor ?? c.accent} size={20} style={{ marginRight: space.md }} /> : null}
      <View style={{ flex: 1 }}>
        <T color={destructive ? 'danger' : 'text'}>{label}</T>
        {subtitle ? (
          <T variant="footnote" color="textSecondary" style={{ marginTop: 2 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {detail ? (
        <T color="textSecondary" style={{ marginLeft: space.sm, maxWidth: '55%' }} numberOfLines={1}>
          {detail}
        </T>
      ) : null}
      {right}
      {chevron ? <Icon name="chevron.right" size={14} color={c.textTertiary} style={{ marginLeft: space.sm }} /> : null}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({ backgroundColor: pressed ? c.surfaceAlt : 'transparent' })}
    >
      {content}
    </Pressable>
  );
}

export function ToggleRow({
  label,
  subtitle,
  value,
  onChange,
  disabled,
}: {
  label: string;
  subtitle?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Row
      label={label}
      subtitle={subtitle}
      disabled={disabled}
      right={<Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} accessibilityHint={subtitle} />}
    />
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'destructive' | 'plain';
  icon?: SFSymbol;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const bg = kind === 'primary' ? c.accent : kind === 'secondary' ? c.surfaceAlt : kind === 'destructive' ? c.danger : 'transparent';
  const fg = kind === 'primary' ? c.onAccent : kind === 'destructive' ? '#FFFFFF' : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        kind === 'plain' && { paddingHorizontal: 0 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Icon name={icon} color={fg} size={17} style={{ marginRight: space.sm }} /> : null}
          <T variant="headline" style={{ color: fg }}>
            {title}
          </T>
        </>
      )}
    </Pressable>
  );
}

export function Badge({ label, color, icon }: { label: string; color: string; icon?: SFSymbol }) {
  return (
    <View style={[styles.badge, { backgroundColor: `${color}1F` }]}>
      {icon ? <Icon name={icon} size={11} color={color} style={{ marginRight: 4 }} /> : null}
      <Text style={[type.caption, { color, fontWeight: '600' }]}>{label}</Text>
    </View>
  );
}

export function ProgressBar({ value, color }: { value: number; color?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: c.surfaceAlt, overflow: 'hidden' }}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height: '100%', backgroundColor: color ?? c.accent }} />
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const { c } = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: c.surfaceAlt }]} accessibilityRole="tablist">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && { backgroundColor: c.surface, shadowOpacity: 0.12 }]}
          >
            <T variant="footnote" style={{ fontWeight: selected ? '600' : '400' }}>
              {o.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field(props: TextInputProps & { label?: string }) {
  const { c } = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
      {label ? (
        <T variant="footnote" color="textSecondary" style={{ marginBottom: 4 }}>
          {label}
        </T>
      ) : null}
      <TextInput
        placeholderTextColor={c.textTertiary}
        style={[type.body, { color: c.text, paddingVertical: 4 }, style]}
        autoCapitalize="none"
        autoCorrect={false}
        {...rest}
      />
    </View>
  );
}

export function Banner({
  icon,
  tone,
  title,
  body,
  action,
}: {
  icon: SFSymbol;
  tone: 'info' | 'warning' | 'danger' | 'local';
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  const { c } = useTheme();
  const color = tone === 'warning' ? c.warning : tone === 'danger' ? c.danger : tone === 'local' ? c.local : c.accent;
  return (
    <View style={[styles.banner, { backgroundColor: `${color}14`, borderColor: `${color}40` }]} accessibilityRole="alert">
      <Icon name={icon} color={color} size={18} style={{ marginTop: 1, marginRight: space.sm }} />
      <View style={{ flex: 1 }}>
        <T variant="callout" style={{ fontWeight: '600' }}>
          {title}
        </T>
        {body ? (
          <T variant="footnote" color="textSecondary" style={{ marginTop: 2 }}>
            {body}
          </T>
        ) : null}
        {action}
      </View>
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: SFSymbol; title: string; body: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: space.xxl, paddingTop: 80 }}>
      <Icon name={icon} size={44} color={c.textTertiary} />
      <T variant="title" style={{ marginTop: space.lg, textAlign: 'center' }}>
        {title}
      </T>
      <T color="textSecondary" style={{ marginTop: space.sm, textAlign: 'center' }}>
        {body}
      </T>
      {action ? <View style={{ marginTop: space.xl, alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 12, minHeight: 48 },
  button: {
    minHeight: 50,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill },
  segmented: { flexDirection: 'row', borderRadius: 9, padding: 2 },
  segment: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 7,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 2,
    shadowOpacity: 0,
  },
  banner: {
    flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space.md,
    marginHorizontal: space.lg,
    marginTop: space.md,
  },
});
