import { useTheme } from '@/theme';

import { Badge } from './ui';

export type Where = 'device' | 'cloud' | 'lan';

export function whereOf(m: { target: 'local' | 'cloud' | null; providerKind: string | null }): Where {
  if (m.target === 'cloud') return 'cloud';
  return m.providerKind === 'custom' ? 'lan' : 'device';
}

/** The always-visible answer to "did this leave my phone?" */
export function TargetBadge({ where, label }: { where: Where; label?: string }) {
  const { c } = useTheme();
  if (where === 'cloud') return <Badge icon="cloud.fill" color={c.cloud} label={label ?? 'Cloud'} />;
  if (where === 'lan') return <Badge icon="desktopcomputer" color={c.lan} label={label ?? 'Your computer'} />;
  return <Badge icon="iphone" color={c.local} label={label ?? 'On device'} />;
}
