// Superforce VR Discord linking: the rules, with no Cloudflare or Discord code in them,
// so they can be tested anywhere. `store` is anything with async get(key), put(key, value)
// and delete(key) (a Durable Object's storage in production, a Map in tests).

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I: easy to type
export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 5 * 60 * 1000;      // a code works for 5 minutes
export const REUSE_WINDOW_MS = 10 * 1000;      // asking again within 10 s gives the same code
export const REWARD_ID = "discord_linked";     // the cosmetic the game unlocks

const PLAYER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function cleanPlayerId(id) {
  return typeof id === "string" && PLAYER_ID_RE.test(id) ? id : null;
}

export function cleanName(name) {
  if (typeof name !== "string") return "";
  return name.replace(/[^\p{L}\p{N} _.\-]/gu, "").trim().slice(0, 24);
}

export function cleanCode(code) {
  if (typeof code !== "string") return null;
  const c = code.toUpperCase().replace(/[\s-]/g, "");
  if (c.length !== CODE_LENGTH) return null;
  for (const ch of c) if (!CODE_ALPHABET.includes(ch)) return null;
  return c;
}

export function randomCode(randomBytes) {
  // randomBytes(n) -> Uint8Array of n random bytes (crypto.getRandomValues)
  // 256 % 32 == 0, so taking each byte mod 32 is unbiased.
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

// Game asks for a code. Returns { code, expires_in } (seconds).
export async function startLink(store, playerId, playerName, now, randomBytes) {
  const pid = cleanPlayerId(playerId);
  if (!pid) return { error: "bad_player_id" };
  const name = cleanName(playerName);

  const pending = await store.get(`pending:${pid}`);
  if (pending && now - pending.created < REUSE_WINDOW_MS && pending.expires > now) {
    return { code: pending.code, expires_in: Math.ceil((pending.expires - now) / 1000) };
  }
  if (pending) await store.delete(`code:${pending.code}`); // only the newest code works

  let code;
  for (let i = 0; i < 10; i++) {
    const c = randomCode(randomBytes);
    const taken = await store.get(`code:${c}`);
    if (!taken || taken.expires <= now) { code = c; break; }
  }
  if (!code) return { error: "busy" };

  const expires = now + CODE_TTL_MS;
  await store.put(`code:${code}`, { player_id: pid, player_name: name, expires });
  await store.put(`pending:${pid}`, { code, created: now, expires });
  return { code, expires_in: Math.ceil(CODE_TTL_MS / 1000) };
}

// Game asks whether this player is linked.
export async function linkStatus(store, playerId, now) {
  const pid = cleanPlayerId(playerId);
  if (!pid) return { error: "bad_player_id" };
  const link = await store.get(`link:${pid}`);
  if (link) {
    return { linked: true, discord_name: link.discord_name, linked_at: link.linked_at, reward: REWARD_ID };
  }
  const pending = await store.get(`pending:${pid}`);
  return { linked: false, code_active: !!(pending && pending.expires > now) };
}

// Someone typed /link CODE in Discord.
// Returns { ok: true, player_name } or { ok: false, reason: "bad_code" | "expired" }.
export async function claimCode(store, rawCode, discordId, discordName, now) {
  const code = cleanCode(rawCode);
  if (!code) return { ok: false, reason: "bad_code" };
  const entry = await store.get(`code:${code}`);
  if (!entry) return { ok: false, reason: "bad_code" };
  await store.delete(`code:${code}`);            // single use, even if it had expired
  if (entry.expires <= now) return { ok: false, reason: "expired" };
  await store.delete(`pending:${entry.player_id}`);

  // one Discord account links one player: linking again moves the link
  const oldPlayer = await store.get(`discord:${discordId}`);
  if (oldPlayer && oldPlayer !== entry.player_id) await store.delete(`link:${oldPlayer}`);
  const oldLink = await store.get(`link:${entry.player_id}`);
  if (oldLink && oldLink.discord_id !== discordId) await store.delete(`discord:${oldLink.discord_id}`);

  await store.put(`link:${entry.player_id}`, {
    discord_id: discordId, discord_name: cleanName(discordName) || "Discord user", linked_at: now,
  });
  await store.put(`discord:${discordId}`, entry.player_id);
  return { ok: true, player_name: entry.player_name };
}
