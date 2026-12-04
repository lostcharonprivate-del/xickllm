import * as LocalAuthentication from 'expo-local-authentication';

export type AuthResult = { ok: true; enforced: boolean } | { ok: false; cancelled: boolean };

/**
 * Face ID / Touch ID with passcode fallback. On a device with no passcode at all there is
 * nothing to authenticate against; the caller gets `enforced: false` and should say so.
 */
export async function authenticate(reason: string): Promise<AuthResult> {
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  if (level === LocalAuthentication.SecurityLevel.NONE) return { ok: true, enforced: false };
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: 'Cancel',
    disableDeviceFallback: false,
  });
  if (result.success) return { ok: true, enforced: true };
  return { ok: false, cancelled: result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel' };
}

export async function biometryLabel(): Promise<string> {
  const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
  if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'Face ID';
  if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'Touch ID';
  return 'Passcode';
}
