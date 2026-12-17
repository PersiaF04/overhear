// Tests only: a software passkey (P-256, "none" attestation) that answers WebAuthn options the way a browser and
// authenticator would, so passkeys.ts is checked against real signatures by the real library.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor>;
/** Just enough CBOR for an attestation object and a COSE key. */
function cbor(v: Cbor): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export function softPasskey(origin: string, { userVerified = true } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }), id = randomBytes(16);
  const cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
  const rpHash = sha(new URL(origin).hostname), flags = (at: boolean) => 0x01 | (userVerified ? 0x04 : 0) | (at ? 0x40 : 0);
  let count = 0;
  const counter = () => { const b = Buffer.alloc(4); b.writeUInt32BE(++count); return b; };
  const client = (type: string, challenge: string, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }));
  return {
    id: b64(id),
    /** navigator.credentials.create(), as JSON. */
    create(options: { challenge: string }) {
      const len = Buffer.from([id.length >> 8, id.length & 255]);
      const authData = Buffer.concat([rpHash, Buffer.from([flags(true)]), counter(), Buffer.alloc(16), len, id, cose]);
      const attestationObject = cbor(new Map<Cbor, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return { id: b64(id), rawId: b64(id), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64(client("webauthn.create", options.challenge)), attestationObject: b64(attestationObject), transports: ["internal"] } };
    },
    /** navigator.credentials.get(), as JSON. origin: pretend to be another site. */
    get(options: { challenge: string }, o = origin) {
      const authenticatorData = Buffer.concat([rpHash, Buffer.from([flags(false)]), counter()]), clientDataJSON = client("webauthn.get", options.challenge, o);
      const signature = sign("sha256", Buffer.concat([authenticatorData, sha(clientDataJSON)]), privateKey);
      return { id: b64(id), rawId: b64(id), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authenticatorData), signature: b64(signature) } };
    },
  };
}
