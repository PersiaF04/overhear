// Passkeys in the browser (docs/accounts-signin.md): the server's options in, the device's answer out.
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api } from "../../lib/api.ts";

export const canUsePasskeys = () => browserSupportsWebAuthn();

/** Cancelling the device prompt is not an error worth showing. */
export const cancelled = (e: unknown) => e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

export async function signInWithPasskey(): Promise<void> {
  const optionsJSON = await api.passkeyOptions() as PublicKeyCredentialRequestOptionsJSON;
  await api.passkeyLogin(await startAuthentication({ optionsJSON }));
}

export async function addPasskey(name?: string) {
  const optionsJSON = await api.myPasskeyOptions() as PublicKeyCredentialCreationOptionsJSON;
  return api.addPasskey(await startRegistration({ optionsJSON }), name);
}
