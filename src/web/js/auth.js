import { api } from "./api.js";

function b64urlToBuf(value) {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - value.length % 4);
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0;i < binary.length; i++)
    bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
function bufToB64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes)
    binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function webauthnSupported() {
  if (!window.PublicKeyCredential || !navigator.credentials)
    return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}
function serializeRegistration(credential) {
  return {
    id: credential.id,
    rawId: bufToB64url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bufToB64url(credential.response.clientDataJSON),
      attestationObject: bufToB64url(credential.response.attestationObject),
      transports: credential.response.getTransports ? credential.response.getTransports() : []
    },
    clientExtensionResults: credential.getClientExtensionResults?.() || {}
  };
}
function serializeAssertion(credential) {
  return {
    id: credential.id,
    rawId: bufToB64url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bufToB64url(credential.response.clientDataJSON),
      authenticatorData: bufToB64url(credential.response.authenticatorData),
      signature: bufToB64url(credential.response.signature),
      userHandle: credential.response.userHandle ? bufToB64url(credential.response.userHandle) : null
    },
    clientExtensionResults: credential.getClientExtensionResults?.() || {}
  };
}
async function registerPasskey(label = "Fingerabdruck / Windows Hello", password = "", code = "") {
  if (!await webauthnSupported()) {
    throw new Error("Dieses Gerät bietet keinen Fingerabdruck und kein Windows Hello.");
  }
  const options = await api.post("/api/auth/webauthn/registration-options", { password, code });
  const publicKey = options.options.publicKey;
  publicKey.challenge = b64urlToBuf(publicKey.challenge);
  publicKey.user.id = b64urlToBuf(publicKey.user.id);
  if (publicKey.excludeCredentials) {
    publicKey.excludeCredentials = publicKey.excludeCredentials.map((cred) => ({ ...cred, id: b64urlToBuf(cred.id) }));
  }
  let credential;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (err) {
    if (err.name === "InvalidStateError")
      throw new Error("Dieser Fingerabdruck ist für dieses Konto bereits registriert.");
    if (err.name === "NotAllowedError")
      throw new Error("Die Fingerabdruck-Registrierung wurde abgebrochen oder ist abgelaufen.");
    throw err;
  }
  return api.post("/api/auth/webauthn/register", {
    challenge_id: options.challenge_id,
    response: serializeRegistration(credential),
    label
  });
}
async function loginWithPasskey(username) {
  if (!await webauthnSupported()) {
    throw new Error("Dieses Gerät hat keinen Fingerabdrucksensor und kein Windows Hello. Bitte mit Passwort anmelden.");
  }
  const options = await api.post("/api/auth/webauthn/login-options", { username: username || undefined });
  const publicKey = options.options.publicKey;
  publicKey.challenge = b64urlToBuf(publicKey.challenge);
  publicKey.allowCredentials = (publicKey.allowCredentials || []).map((cred) => ({
    ...cred,
    id: b64urlToBuf(cred.id),
    transports: cred.transports || undefined
  }));
  let assertion;
  try {
    assertion = await navigator.credentials.get({ publicKey });
  } catch (err) {
    if (err.name === "NotAllowedError")
      throw new Error("Die Anmeldung per Fingerabdruck wurde abgebrochen oder ist abgelaufen.");
    if (err.name === "SecurityError")
      throw new Error("Die Anmeldung per Fingerabdruck muss über dieselbe Adresse erfolgen wie die Registrierung.");
    throw err;
  }
  return api.post("/api/auth/webauthn/login", {
    challenge_id: options.challenge_id,
    response: serializeAssertion(assertion)
  });
}
async function loginWithPassword(username, password) {
  return api.post("/api/auth/login", { username, password });
}

export { b64urlToBuf, bufToB64url, loginWithPasskey, loginWithPassword, registerPasskey, serializeAssertion, serializeRegistration, webauthnSupported };
