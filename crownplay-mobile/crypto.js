// CrownPlay E2E DM crypto v1 — shared by mobile PWA + Chrome extension (same file).
// ECDH P-256 device keys, HKDF-SHA256, AES-256-CBC + HMAC-SHA256 (encrypt-then-MAC),
// one envelope per recipient/sender device. Server stores ciphertext only.
// Honest limit: static device keys = no forward secrecy yet; a stolen device
// private key can decrypt that device's history. Double Ratchet is the upgrade path.
const subtle = globalThis.crypto.subtle;
export const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s) => {
  const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(String(s).length / 4) * 4, "="));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
const enc = new TextEncoder(), dec = new TextDecoder();
export function newDeviceId() {
  return "dev-" + b64u(crypto.getRandomValues(new Uint8Array(12)));
}
/** storage: {get():Promise<object|null>, set(obj):Promise<void>} — private JWK stays on device. */
export async function ensureDeviceKey(storage, label) {
  const saved = await storage.get();
  if (saved?.privateJwk && saved?.publicKey && saved?.deviceId) {
    return { ...saved, privateKey: await subtle.importKey("jwk", saved.privateJwk,
      { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) };
  }
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const record = { deviceId: newDeviceId(), label,
    publicKey: b64u(await subtle.exportKey("raw", pair.publicKey)),
    privateJwk: await subtle.exportKey("jwk", pair.privateKey) };
  await storage.set(record);
  return { ...record, privateKey: pair.privateKey };
}
async function importPublic(publicKeyB64u) {
  return subtle.importKey("raw", unb64u(publicKeyB64u), { name: "ECDH", namedCurve: "P-256" }, true, []);
}
async function deriveKeys(privateKey, peerPublicKeyB64u, senderPublicKeyB64u, targetPublicKeyB64u) {
  const shared = await subtle.deriveBits(
    { name: "ECDH", public: await importPublic(peerPublicKeyB64u) }, privateKey, 256);
  const salt = await subtle.digest("SHA-256",
    new Uint8Array([...unb64u(senderPublicKeyB64u), ...unb64u(targetPublicKeyB64u)]));
  const hkdf = await subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("crownplay-dm-v1") }, hkdf, 512));
  return { encKey: bits.slice(0, 32), macKey: bits.slice(32, 64) };
}
async function hmac(macKeyBytes, data) {
  const key = await subtle.importKey("raw", macKeyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return new Uint8Array(await subtle.sign("HMAC", key, data));
}
export async function encryptForDevice(text, sender, target, iv = crypto.getRandomValues(new Uint8Array(16))) {
  const { encKey, macKey } = await deriveKeys(sender.privateKey, target.publicKey, sender.publicKey, target.publicKey);
  const aes = await subtle.importKey("raw", encKey, { name: "AES-CBC" }, false, ["encrypt"]);
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-CBC", iv }, aes, enc.encode(text)));
  const mac = await hmac(macKey, new Uint8Array([...iv, ...ct]));
  return { deviceId: target.deviceId, iv: b64u(iv), ct: b64u(ct), mac: b64u(mac) };
}
/** targets: recipient devices + sender's other devices (so own history reads everywhere). */
export async function encryptMessage(text, sender, targets) {
  const seen = new Set(); const envelopes = [];
  for (const target of targets) {
    if (seen.has(target.deviceId)) continue; seen.add(target.deviceId);
    envelopes.push(await encryptForDevice(text, sender, target));
  }
  return { v: 1, alg: "ECDH-P256+HKDF-SHA256+AES-256-CBC+HMAC-SHA256",
    senderDevice: sender.deviceId, envelopes };
}
/** senderPublicKey: public key of envelope.senderDevice (from key directory). */
export async function decryptMessage(message, own, senderPublicKey) {
  const envlp = message.envelope;
  const mine = envlp?.envelopes?.find(e => e.deviceId === own.deviceId);
  if (!mine) return null; // encrypted for another of my devices / key rotated
  const { encKey, macKey } = await deriveKeys(own.privateKey, senderPublicKey, senderPublicKey, own.publicKey);
  const iv = unb64u(mine.iv), ct = unb64u(mine.ct);
  const expected = await hmac(macKey, new Uint8Array([...iv, ...ct]));
  const given = unb64u(mine.mac);
  if (expected.length !== given.length || !expected.every((b, i) => b === given[i]))
    throw new Error("Message failed its integrity check.");
  const aes = await subtle.importKey("raw", encKey, { name: "AES-CBC" }, false, ["decrypt"]);
  return dec.decode(await subtle.decrypt({ name: "AES-CBC", iv }, aes, ct));
}
export async function fingerprint(publicKeyB64u) {
  const hash = new Uint8Array(await subtle.digest("SHA-256", unb64u(publicKeyB64u)));
  return [...hash.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join(" ").toUpperCase();
}
