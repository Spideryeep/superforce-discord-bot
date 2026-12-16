// Superforce VR link bot, running on Cloudflare Workers (free plan).
//
//   POST /interactions          Discord sends /link here (signed, checked with the app's public key)
//   POST /api/link/start        game: { player_id, player_name } -> { code, expires_in }
//   GET  /api/link/status?player_id=...  game: -> { linked, discord_name?, reward? }
//   GET  /                      "ok", to check it's running
//
// Everything is kept in one Durable Object (strongly consistent, so a code works the
// moment the game shows it).

import { DurableObject } from "cloudflare:workers";
import { startLink, linkStatus, claimCode } from "./logic.js";
import { verifyDiscordRequest } from "./verify.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const CLEANUP_EVERY_MS = 60 * 60 * 1000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export class LinkStore extends DurableObject {
  async start(playerId, playerName) {
    await this.ensureCleanup();
    return startLink(this.ctx.storage, playerId, playerName, Date.now(), randomBytes);
  }
  async status(playerId) {
    return linkStatus(this.ctx.storage, playerId, Date.now());
  }
  async claim(code, discordId, discordName) {
    return claimCode(this.ctx.storage, code, discordId, discordName, Date.now());
  }
  async ensureCleanup() {
    if ((await this.ctx.storage.getAlarm()) == null) {
      await this.ctx.storage.setAlarm(Date.now() + CLEANUP_EVERY_MS);
    }
  }
  // once an hour: forget codes nobody used
  async alarm() {
    const now = Date.now();
    const codes = await this.ctx.storage.list({ prefix: "code:" });
    for (const [key, v] of codes) if (!v || v.expires <= now) await this.ctx.storage.delete(key);
    const pend = await this.ctx.storage.list({ prefix: "pending:" });
    for (const [key, v] of pend) if (!v || v.expires <= now) await this.ctx.storage.delete(key);
    if (codes.size || pend.size) await this.ctx.storage.setAlarm(now + CLEANUP_EVERY_MS);
  }
}

function store(env) {
  return env.STORE.get(env.STORE.idFromName("main"));
}

const MESSAGES = {
  bad_code: "That code didn't work. Open the Discord tab on the computer in Superforce VR, press LINK DISCORD, and type the new code here within 5 minutes.",
  expired: "That code ran out (codes last 5 minutes). Press LINK DISCORD in the game again for a new one.",
};

async function handleInteraction(request, env) {
  const body = await request.text();
  const ok = await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY);
  if (!ok) return new Response("bad signature", { status: 401 });

  const interaction = JSON.parse(body);
  if (interaction.type === 1) return json({ type: 1 });            // PING from Discord

  const reply = (content) => json({ type: 4, data: { content, flags: 64 } }); // only they see it

  if (interaction.type === 2 && interaction.data?.name === "link") {
    const user = interaction.member?.user || interaction.user;
    if (!user?.id) return reply("I couldn't tell who you are. Try again in the server.");
    const code = interaction.data.options?.find((o) => o.name === "code")?.value;
    const result = await store(env).claim(code, user.id, user.global_name || user.username);
    if (!result.ok) return reply(MESSAGES[result.reason] || MESSAGES.bad_code);
    const who = result.player_name ? ` to **${result.player_name}**` : "";
    return reply(`Linked${who}! Your Discord cosmetic is unlocked in Superforce VR. It shows up in game in a few seconds.`);
  }
  return reply("I don't know that command.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/interactions" && request.method === "POST") {
        return await handleInteraction(request, env);
      }
      if (url.pathname === "/api/link/start" && request.method === "POST") {
        let data = {};
        try { data = await request.json(); } catch { return json({ error: "bad_json" }, 400); }
        const result = await store(env).start(data.player_id, data.player_name);
        return json(result, result.error ? 400 : 200);
      }
      if (url.pathname === "/api/link/status" && request.method === "GET") {
        const result = await store(env).status(url.searchParams.get("player_id"));
        return json(result, result.error ? 400 : 200);
      }
      if (url.pathname === "/") return new Response("Superforce link bot is running");
      return json({ error: "not_found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server_error" }, 500);
    }
  },
};
