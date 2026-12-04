import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { OnboardingFrame } from '@/components/OnboardingFrame';
import { ProviderKeyForm } from '@/components/ProviderKeyForm';
import { Banner, Button, Segmented, T } from '@/components/ui';
import { useIsPro } from '@/hooks/data';
import { PROVIDERS } from '@/lib/providers/catalog';
import { defaultEndpoint } from '@/lib/providers/registry';
import type { ProviderKind } from '@/lib/providers/types';
import { canAddEndpoint } from '@/lib/purchases/gates';
import { useEndpoints, type EndpointEntry } from '@/stores/endpoints';
import { requestConsent } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { space } from '@/theme';

const FEATURED: Exclude<ProviderKind, 'custom'>[] = ['openai', 'anthropic', 'google'];

export default function CloudStep() {
  const [kind, setKind] = useState<Exclude<ProviderKind, 'custom'>>('openai');
  const [saved, setSaved] = useState<EndpointEntry | null>(null);
  const grantConsent = useEndpoints((s) => s.grantConsent);
  const endpoints = useEndpoints((s) => s.endpoints);
  const isPro = useIsPro();
  // Same free-plan limit as Models › Add provider (an existing provider of this kind can be re-keyed).
  const allowed = endpoints.some((e) => e.kind === kind) || canAddEndpoint(endpoints, defaultEndpoint(kind, `new-${kind}`), isPro);
  const finish = () => {
    useSettings.getState().set({ onboarded: true });
    router.replace('/chats');
  };

  const onSaved = async (entry: EndpointEntry) => {
    setSaved(entry);
    // Shown before this key is ever used to send a message.
    if (await requestConsent(entry)) grantConsent(entry);
  };

  return (
    <OnboardingFrame
      step={3}
      title="Bring your own key"
      subtitle="Optional. Add one cloud provider now to use it alongside on-device models; the free version includes one."
      footer={<Button title={saved ? 'Start chatting' : 'Skip, on-device only'} kind={saved ? 'primary' : 'secondary'} onPress={finish} />}
    >
      {saved ? (
        <Banner
          icon="checkmark.circle.fill"
          tone="local"
          title={`${saved.displayName} is ready`}
          body={`Default model: ${saved.model}. More providers and models can be added in the Models tab.`}
        />
      ) : (
        <View>
          <Segmented options={FEATURED.map((k) => ({ value: k, label: PROVIDERS[k].displayName }))} value={kind} onChange={setKind} />
          {allowed ? (
            <View style={{ marginHorizontal: -space.lg }}>
              <ProviderKeyForm kind={kind} onSaved={(e) => void onSaved(e)} submitLabel="Add key" />
            </View>
          ) : (
            <Banner
              icon="lock.fill"
              tone="info"
              title="One cloud provider is included"
              body="You already have one. More providers come with Pro, in the Models tab."
            />
          )}
          <T variant="footnote" color="textSecondary" style={{ marginTop: space.lg }}>
            xAI, Mistral, DeepSeek, Groq, Perplexity, OpenRouter and your own Ollama or LM Studio server are in the Models tab.
          </T>
        </View>
      )}
    </OnboardingFrame>
  );
}
