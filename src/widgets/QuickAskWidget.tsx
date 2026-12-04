import { HStack, Image, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit, padding, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

/**
 * Home Screen widget: start a chat or jump back into the last one.
 * Everything the layout shows arrives through props — the widget runtime can't read app state.
 * Props cross to native as a dictionary, which can't hold null: "" means "none".
 */
export type QuickAskProps = {
  pro: boolean;
  newChatUrl: string;
  paywallUrl: string;
  recentTitle: string;
  recentUrl: string;
  /** Model label of the last reply. */
  recentWhere: string;
  /** Default on-device model, when one is installed. */
  deviceModel: string;
};

const QuickAsk = (props: QuickAskProps, environment: WidgetEnvironment) => {
  'widget';
  const accent = '#3355E0';
  const background = environment.colorScheme === 'dark' ? '#1C1C1E' : '#FFFFFF';

  if (!props.pro) {
    return (
      <VStack alignment="leading" spacing={6} modifiers={[widgetURL(props.paywallUrl), containerBackground(background, 'widget')]}>
        <Image systemName="sparkles" size={22} color={accent} />
        <Spacer />
        <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>Widgets are part of Pro</Text>
        <Text modifiers={[font({ size: 12 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>Tap to see what’s included</Text>
      </VStack>
    );
  }

  const deviceLine = props.deviceModel !== '' ? `On device: ${props.deviceModel}` : 'Your models, your keys';

  if (environment.widgetFamily === 'systemSmall') {
    return (
      <VStack alignment="leading" spacing={4} modifiers={[widgetURL(props.newChatUrl), containerBackground(background, 'widget')]}>
        <Image systemName="bubble.left.and.text.bubble.right.fill" size={24} color={accent} />
        <Spacer />
        <Text modifiers={[font({ size: 17, weight: 'bold' })]}>New chat</Text>
        <Text modifiers={[font({ size: 12 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(2)]}>{deviceLine}</Text>
      </VStack>
    );
  }

  return (
    <HStack spacing={12} modifiers={[containerBackground(background, 'widget')]}>
      <Link destination={props.newChatUrl}>
        <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 4 })]}>
          <Image systemName="square.and.pencil" size={22} color={accent} />
          <Spacer />
          <Text modifiers={[font({ size: 16, weight: 'bold' })]}>New chat</Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(2)]}>{deviceLine}</Text>
        </VStack>
      </Link>
      <Spacer />
      {props.recentUrl !== '' && props.recentTitle !== '' ? (
        <Link destination={props.recentUrl}>
          <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 4 })]}>
            <Image systemName="clock.arrow.circlepath" size={20} color="#8E8E96" />
            <Spacer />
            <Text modifiers={[font({ size: 11 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>Continue</Text>
            <Text modifiers={[font({ size: 14, weight: 'semibold' }), lineLimit(2)]}>{props.recentTitle}</Text>
            {props.recentWhere !== '' ? (
              <Text modifiers={[font({ size: 11 }), foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}>{props.recentWhere}</Text>
            ) : null}
          </VStack>
        </Link>
      ) : (
        <VStack alignment="leading" spacing={4}>
          <Text modifiers={[font({ size: 12 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>No chats yet</Text>
        </VStack>
      )}
    </HStack>
  );
};

function define() {
  return createWidget<QuickAskProps>('QuickAsk', QuickAsk, {
    pro: false,
    newChatUrl: 'hybridllm://new',
    paywallUrl: 'hybridllm://paywall',
    recentTitle: '',
    recentUrl: '',
    recentWhere: '',
    deviceModel: '',
  });
}

// Registering with native code can throw (no App Group entitlement, widgets unavailable). Catch it
// here, at the call, so a widget problem can never stop the app from starting.
let quickAsk: ReturnType<typeof define> | null;
try {
  quickAsk = define();
} catch {
  quickAsk = null;
}

export default quickAsk;
