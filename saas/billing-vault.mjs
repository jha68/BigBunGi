const encoder = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const unhex = (value) => Uint8Array.from(value.match(/../g), (byte) => parseInt(byte, 16));

async function keyFor(secret, userId) {
  const material = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), "HKDF", false, ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      // Preserve the key derivation and envelope for stored billing keys.
      salt: encoder.encode("bigbungi-vault-v1"),
      info: encoder.encode(`billing/${userId}`),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function parameters(userId, iv) {
  return { name: "AES-GCM", iv, additionalData: encoder.encode(`bigbungi/billing/${userId}/v1`) };
}

export async function encryptBillingKey(billingKey, secret, userId) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    parameters(userId, iv),
    await keyFor(secret, userId),
    encoder.encode(JSON.stringify({ billingKey })),
  );
  return JSON.stringify({ version: 1, iv: hex(iv), data: hex(new Uint8Array(encrypted)) });
}

export async function decryptBillingKey(value, secret, userId) {
  const record = JSON.parse(value);
  if (
    record.version !== 1 ||
    !/^[a-f0-9]{24}$/.test(record.iv) ||
    !/^[a-f0-9]+$/.test(record.data) ||
    record.data.length % 2
  )
    throw new Error("invalid-vault");
  const decrypted = await crypto.subtle.decrypt(
    parameters(userId, unhex(record.iv)),
    await keyFor(secret, userId),
    unhex(record.data),
  );
  return JSON.parse(new TextDecoder().decode(decrypted)).billingKey;
}
