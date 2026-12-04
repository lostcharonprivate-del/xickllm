import { router } from 'expo-router';
import { useState } from 'react';

import { ProviderKeyForm } from '@/components/ProviderKeyForm';
import { Row, Screen, Section } from '@/components/ui';
import { useIsPro } from '@/hooks/data';
import { CLOUD_PROVIDER_ORDER, PROVIDERS } from '@/lib/providers/catalog';
import { defaultEndpoint } from '@/lib/providers/registry';
import type { ProviderKind } from '@/lib/providers/types';
import { canAddEndpoint } from '@/lib/purchases/gates';
import { useEndpoints, type EndpointEntry } from '@/stores/endpoints';
import { requestConsent } from '@/stores/runtime';

export default function AddProvider() {
  const endpoints = useEndpoints((s) => s.endpoints);
  const grantConsent = useEndpoints((s) => s.grantConsent);
  const isPro = useIsPro();
  const [kind, setKind] = useState<Exclude<ProviderKind, 'custom'> | null>(null);

  const onSaved = async (entry: EndpointEntry) => {
    // Consent before this provider ever receives a message.
    if (await requestConsent(entry)) grantConsent(entry);
    router.replace(`/provider/${entry.instanceId}`);
  };

  if (kind) {
    return (
      <Screen>
        <ProviderKeyForm kind={kind} onSaved={(e) => void onSaved(e)} />
      </Screen>
    );
  }

  const configured = new Set(endpoints.map((e) => e.kind));
  return (
    <Screen>
      <Section title="Cloud providers" footer="Use your own API key. You’re billed by the provider; this app never sees your usage.">
        {CLOUD_PROVIDER_ORDER.map((k) => {
          const allowed = canAddEndpoint(endpoints, defaultEndpoint(k, `new-${k}`), isPro);
          return (
            <Row
              key={k}
              label={PROVIDERS[k].displayName}
              detail={configured.has(k) ? 'Added' : undefined}
              disabled={configured.has(k) || !allowed}
              onPress={() => setKind(k)}
              chevron
            />
          );
        })}
      </Section>
    </Screen>
  );
}
