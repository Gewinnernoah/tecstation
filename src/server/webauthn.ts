import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

/** Minimal, dependency-free WebAuthn verification (ES256 & RS256). */

export function b64urlEncode(buf: Uint8Array | ArrayBuffer): string {
  return Buffer.from(buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function b64urlDecode(value: string): Buffer {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

/* -------------------------------------------------------------- CBOR decode */

function decodeCbor(buf: Uint8Array, offset = 0): { value: any; offset: number } {
  const first = buf[offset];
  if (first === undefined) throw new Error("CBOR: unexpected end");
  const major = first >> 5;
  const info = first & 0x1f;
  let cursor = offset + 1;
  let length = info;

  if (info === 24) {
    length = buf[cursor];
    cursor += 1;
  } else if (info === 25) {
    length = (buf[cursor] << 8) | buf[cursor + 1];
    cursor += 2;
  } else if (info === 26) {
    length = (buf[cursor] << 24) | (buf[cursor + 1] << 16) | (buf[cursor + 2] << 8) | buf[cursor + 3];
    cursor += 4;
  } else if (info === 27) {
    const view = new DataView(buf.buffer, buf.byteOffset + cursor, 8);
    length = Number(view.getBigUint64(0));
    cursor += 8;
  } else if (info === 31) {
    length = -1; // indefinite
  }

  switch (major) {
    case 0:
      return { value: length, offset: cursor };
    case 1:
      return { value: -1 - length, offset: cursor };
    case 2: {
      if (length === -1) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (buf[cursor] !== 0xff) {
          const item = decodeCbor(buf, cursor);
          chunks.push(new Uint8Array(item.value));
          total += item.value.length;
          cursor = item.offset;
        }
        const joined = new Uint8Array(total);
        let at = 0;
        for (const c of chunks) {
          joined.set(c, at);
          at += c.length;
        }
        return { value: joined, offset: cursor + 1 };
      }
      const bytes = buf.slice(cursor, cursor + length);
      return { value: bytes, offset: cursor + length };
    }
    case 3: {
      if (length === -1) throw new Error("CBOR: indefinite text not supported");
      const text = Buffer.from(buf.slice(cursor, cursor + length)).toString("utf8");
      return { value: text, offset: cursor + length };
    }
    case 4: {
      const arr: any[] = [];
      for (let i = 0; i < length; i++) {
        const item = decodeCbor(buf, cursor);
        arr.push(item.value);
        cursor = item.offset;
      }
      return { value: arr, offset: cursor };
    }
    case 5: {
      const map = new Map<any, any>();
      for (let i = 0; i < length; i++) {
        const k = decodeCbor(buf, cursor);
        cursor = k.offset;
        const v = decodeCbor(buf, cursor);
        cursor = v.offset;
        map.set(k.value, v.value);
      }
      return { value: map, offset: cursor };
    }
    case 6: {
      const tagged = decodeCbor(buf, cursor);
      return { value: tagged.value, offset: tagged.offset };
    }
    case 7:
      if (info === 20) return { value: false, offset: cursor };
      if (info === 21) return { value: true, offset: cursor };
      if (info === 22) return { value: null, offset: cursor };
      if (info === 25) return { value: readHalf(buf, offset + 1), offset: cursor };
      if (info === 26) return { value: new DataView(buf.buffer, buf.byteOffset + offset + 1, 4).getFloat32(0), offset: cursor };
      if (info === 27) return { value: new DataView(buf.buffer, buf.byteOffset + offset + 1, 8).getFloat64(0), offset: cursor };
      return { value: null, offset: cursor };
    default:
      throw new Error("CBOR: unsupported major type");
  }
}

function readHalf(buf: Uint8Array, offset: number): number {
  const half = (buf[offset] << 8) | buf[offset + 1];
  const exp = (half & 0x7c00) >> 10;
  const frac = half & 0x03ff;
  if (exp === 0) return frac / 1024 * 2 ** -14;
  if (exp === 31) return frac ? NaN : Infinity;
  return (1 + frac / 1024) * 2 ** (exp - 15);
}

/* ------------------------------------------------------------- authenticator */

export type ParsedAuthData = {
  rpIdHash: Buffer;
  flags: number;
  counter: number;
  aaguid?: string;
  credentialId?: Buffer;
  coseKey?: any;
};

export function parseAuthData(buf: Uint8Array): ParsedAuthData {
  const rpIdHash = Buffer.from(buf.slice(0, 32));
  const flags = buf[32];
  const counter = Buffer.from(buf.slice(33, 37)).readUInt32BE(0);
  const out: ParsedAuthData = { rpIdHash, flags, counter };
  if (flags & 0x40) {
    out.aaguid = Buffer.from(buf.slice(37, 53)).toString("hex");
    const credIdLen = Buffer.from(buf.slice(53, 55)).readUInt16BE(0);
    out.credentialId = Buffer.from(buf.slice(55, 55 + credIdLen));
    const cose = decodeCbor(buf, 55 + credIdLen).value as Map<number, any>;
    out.coseKey = cose;
  }
  return out;
}

export function coseToJwk(cose: Map<number, any>): { jwk: any; alg: number } {
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2) {
    if (cose.get(-1) !== 1) throw new Error("Only P-256 EC keys are supported");
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: b64urlEncode(cose.get(-2)),
      y: b64urlEncode(cose.get(-3)),
    };
    return { jwk, alg: alg ?? -7 };
  }
  if (kty === 3) {
    const jwk = {
      kty: "RSA",
      n: b64urlEncode(cose.get(-1)),
      e: b64urlEncode(cose.get(-2)),
    };
    return { jwk, alg: alg ?? -257 };
  }
  throw new Error("Unsupported credential key type");
}

export type RegistrationInput = {
  response: any;
  expectedChallenge: string;
  expectedOrigin: string;
  rpId: string;
};

export function verifyRegistration(input: RegistrationInput) {
  const { response } = input;
  if (!response || !response.response) throw new Error("Registrierungsantwort fehlt");
  const clientDataJSON = Buffer.from(b64urlDecode(response.response.clientDataJSON));
  const clientData = JSON.parse(clientDataJSON.toString("utf8"));
  if (clientData.type !== "webauthn.create") throw new Error("Ungültiger Registrierungstyp");
  if (clientData.challenge !== input.expectedChallenge) throw new Error("Sicherheitsprüfung fehlgeschlagen");
  verifyOrigin(clientData.origin, input.expectedOrigin);

  const attestation = decodeCbor(b64urlDecode(response.response.attestationObject)).value as Map<string, any>;
  const authDataBytes: Uint8Array = attestation.get("authData");
  if (!authDataBytes) throw new Error("Authentifizierungsdaten fehlen");
  const authData = parseAuthData(authDataBytes);
  if (!authData.credentialId || !authData.coseKey) throw new Error("Anmeldedaten fehlen");
  if (!(authData.flags & 0x01)) throw new Error("Anwesenheit konnte nicht bestätigt werden");
  if (authData.rpIdHash.compare(createHash("sha256").update(input.rpId).digest()) !== 0) {
    throw new Error("Domänenprüfung fehlgeschlagen");
  }
  const { jwk, alg } = coseToJwk(authData.coseKey);
  const idFromClient = response.id ? b64urlDecode(response.id) : authData.credentialId;
  if (Buffer.compare(idFromClient, authData.credentialId) !== 0) throw new Error("Credential ID mismatch");
  return {
    credentialId: b64urlEncode(authData.credentialId),
    publicKey: { jwk, alg, rpId: input.rpId },
    counter: authData.counter,
    transports: Array.isArray(response.response.transports) ? response.response.transports : [],
  };
}

export type AssertionInput = {
  response: any;
  expectedChallenge: string;
  expectedOrigin: string;
  stored: { jwk: any; alg: number; rpId: string };
  counter: number;
};

export function verifyAssertion(input: AssertionInput) {
  const { response } = input;
  if (!response || !response.response) throw new Error("Anmeldeantwort fehlt");
  const clientDataJSON = Buffer.from(b64urlDecode(response.response.clientDataJSON));
  const clientData = JSON.parse(clientDataJSON.toString("utf8"));
  if (clientData.type !== "webauthn.get") throw new Error("Ungültiger Anmeldetyp");
  if (clientData.challenge !== input.expectedChallenge) throw new Error("Sicherheitsprüfung fehlgeschlagen");
  verifyOrigin(clientData.origin, input.expectedOrigin);

  const authDataBytes = Buffer.from(b64urlDecode(response.response.authenticatorData));
  const authData = parseAuthData(authDataBytes);
  if (authData.rpIdHash.compare(createHash("sha256").update(input.stored.rpId).digest()) !== 0) {
    throw new Error("Domänenprüfung fehlgeschlagen");
  }
  if (!(authData.flags & 0x01)) throw new Error("Anwesenheit konnte nicht bestätigt werden");

  const clientDataHash = createHash("sha256").update(clientDataJSON).digest();
  const signedData = Buffer.concat([authDataBytes, clientDataHash]);
  const signature = Buffer.from(b64urlDecode(response.response.signature));
  const key = createPublicKey({ key: input.stored.jwk, format: "jwk" });
  const isValid = cryptoVerify("sha256", signedData, { key, dsaEncoding: "der" }, signature);
  if (!isValid) throw new Error("Signaturprüfung fehlgeschlagen");
  if (input.counter > 0 && authData.counter > 0 && authData.counter <= input.counter) {
    throw new Error("Sicherheitszähler unverändert (möglicherweise kopierter Schlüssel)");
  }
  return { counter: Math.max(authData.counter, input.counter) };
}

function verifyOrigin(origin: string, expected: string) {
  if (!origin) throw new Error("Ursprungsadresse fehlt");
  const actual = new URL(origin);
  const exp = new URL(expected);
  if (actual.origin === exp.origin) return;
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (loopback.includes(actual.hostname) && loopback.includes(exp.hostname)) return;
  throw new Error("Ursprungsadresse stimmt nicht überein");
}
