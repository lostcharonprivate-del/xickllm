import { HStack, Image, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { activityBackgroundTint, font, foregroundStyle, lineLimit, monospacedDigit, padding } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';

/**
 * Lock Screen / Dynamic Island progress for long work: multi-gigabyte model downloads and long
 * replies. Props carry everything the layout needs (the activity runtime can't read app state).
 */
export type ProgressActivityProps = {
  kind: 'download' | 'reply';
  title: string;
  detail: string;
  /** 0…1, or null for indeterminate (replies). */
  progress: number | null;
  /** ms since epoch; drives the elapsed timer for replies. */
  startedAt: number;
  state: 'running' | 'paused' | 'done' | 'failed';
};

const ProgressActivity = (props: ProgressActivityProps, environment: LiveActivityEnvironment) => {
  'widget';
  const accent = environment.isLuminanceReduced ? '#FFFFFF' : '#7D93FF';
  const icon =
    props.state === 'done'
      ? 'checkmark.circle.fill'
      : props.state === 'failed'
        ? 'exclamationmark.triangle.fill'
        : props.state === 'paused'
          ? 'pause.circle.fill'
          : props.kind === 'download'
            ? 'arrow.down.circle.fill'
            : 'text.bubble.fill';
  const percent = props.progress === null ? null : `${Math.round(props.progress * 100)}%`;
  const trailing =
    percent !== null ? (
      <Text modifiers={[monospacedDigit(), font({ size: 14, weight: 'semibold' })]}>{percent}</Text>
    ) : props.state === 'running' ? (
      <Text date={new Date(props.startedAt)} dateStyle="timer" modifiers={[monospacedDigit(), font({ size: 14 })]} />
    ) : (
      <Image systemName={icon} color={accent} />
    );

  return {
    banner: (
      <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 16 }), activityBackgroundTint('#111217')]}>
        <HStack spacing={10}>
          <Image systemName={icon} size={22} color={accent} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle('#FFFFFF'), lineLimit(1)]}>{props.title}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('#A6A6AE'), lineLimit(1)]}>{props.detail}</Text>
          </VStack>
          <Spacer />
          {trailing}
        </HStack>
        {props.progress !== null && props.state !== 'done' ? <ProgressView value={props.progress} /> : null}
      </VStack>
    ),
    compactLeading: <Image systemName={icon} color={accent} />,
    compactTrailing: trailing,
    minimal: <Image systemName={icon} color={accent} />,
    expandedLeading: <Image systemName={icon} size={26} color={accent} />,
    expandedTrailing: trailing,
    expandedBottom: (
      <VStack alignment="leading" spacing={6}>
        <Text modifiers={[font({ size: 15, weight: 'semibold' }), lineLimit(1)]}>{props.title}</Text>
        <Text modifiers={[font({ size: 13 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(1)]}>{props.detail}</Text>
        {props.progress !== null && props.state !== 'done' ? <ProgressView value={props.progress} /> : null}
      </VStack>
    ),
  };
};

// Registering with native code can throw where Live Activities are unavailable; contain it here.
let progressActivity: ReturnType<typeof createLiveActivity<ProgressActivityProps>> | null;
try {
  progressActivity = createLiveActivity<ProgressActivityProps>('ProgressActivity', ProgressActivity);
} catch {
  progressActivity = null;
}

export default progressActivity;
