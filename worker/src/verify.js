// Checks that a request really came from Discord (Ed25519 signature over timestamp + body).

function hexToBytes(hex) {
  if (typeof hex !== "string" || !/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

let cachedKey = null;
let cachedKeyHex = null;

async function importKey(publicKeyHex) {
  if (cachedKey && cachedKeyHex === publicKeyHex) return cachedKey;
  const raw = hexToBytes(publicKeyHex);
  if (!raw || raw.length !== 32) throw new Error("DISCORD_PUBLIC_KEY is missing or wrong");
  let key;
  try {
    key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    // older Workers runtimes call it NODE-ED25519
    key = await crypto.subtle.importKey("raw", raw, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, false, ["verify"]);
  }
  cachedKey = key;
  cachedKeyHex = publicKeyHex;
  return key;
}

export async function verifyDiscordRequest(request, body, publicKeyHex) {
  const signature = hexToBytes(request.headers.get("x-signature-ed25519") || "");
  const timestamp = request.headers.get("x-signature-timestamp") || "";
  if (!signature || signature.length !== 64 || !timestamp) return false;
  const key = await importKey(publicKeyHex);
  const algo = key.algorithm?.name === "NODE-ED25519" ? { name: "NODE-ED25519" } : { name: "Ed25519" };
  return crypto.subtle.verify(algo, key, signature, new TextEncoder().encode(timestamp + body));
}
