# Discord linking: what the game does (Godot and Unity)

Players link their game to Discord to unlock an exclusive cosmetic that can't be bought.
The game shows a random code, the player types `/link CODE` in Leo's Discord server, and
the game sees the link a few seconds later.

## The Discord tab on the computer

The Discord tab gets two buttons (move down to pick one, press ENTER):

- **JOIN DISCORD**: opens the invite, as the tab does now: `https://discord.gg/GUjMBaTNYf`
- **LINK DISCORD**: shows a code (below)

## Server address

All calls go to one address, kept in one constant so it's easy to change:

```
LINK_API_BASE = "https://superforce-link.<leo's-workers-name>.workers.dev"
```

The real address is printed by the "Set up /link bot" run once Leo has set it up; the
coordinator passes it on. Until then the calls fail, and the game shows
"LINKING ISN'T READY YET" (see Errors).

## Player ID

On first launch make a random ID and save it on the headset next to the other saves,
for example 32 hex characters from a secure random source. Never change it afterwards.
Allowed characters: letters, digits, `-` and `_`, 8 to 64 long. Godot and Unity keep
their own IDs (they're separate installs).

## 1. LINK DISCORD pressed: get a code

```
POST {LINK_API_BASE}/api/link/start
Content-Type: application/json

{"player_id": "<player id>", "player_name": "<name tag, up to 24 chars>"}
```

Answer (200):

```
{"code": "K7QM3D", "expires_in": 300}
```

- Show the code big, with: `TYPE /link K7QM3D IN THE SUPERFORCE DISCORD`
  and a countdown from `expires_in` seconds (5 minutes).
- Codes are 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0, O, 1 or I).
- Each code is random, works once, and stops working after 5 minutes or when a newer
  code is made for the same player. Pressing LINK again within 10 seconds gives the same
  code back, so double presses are harmless.
- When the countdown ends, show `CODE RAN OUT, PRESS LINK DISCORD AGAIN`.

## 2. While the code is on screen: check for the link

```
GET {LINK_API_BASE}/api/link/status?player_id=<player id>
```

Ask every 3 seconds while the code screen is open and the code hasn't run out. Stop
asking when the player leaves the screen, the code runs out, or the answer says linked.

Answers (200):

```
{"linked": false, "code_active": true}
{"linked": true, "discord_name": "leo", "linked_at": 1797458000000, "reward": "discord_linked"}
```

When `linked` is true:

- Unlock the reward cosmetic (`reward` is `discord_linked`) and save it on the headset.
- Show `LINKED TO <discord_name>! YOUR DISCORD COSMETIC IS IN YOUR WARDROBE`.
- Never take the cosmetic away again, even if a later check says `linked: false`
  (that happens when the same Discord account links a different player).

## 3. On start: restore the cosmetic

Once per launch, after loading the save, ask `status` once. If `linked` is true and the
cosmetic isn't unlocked, unlock it. The Discord tab can then show `LINKED: <discord_name>`
above the buttons. LINK DISCORD still works after linking (to link again).

## The cosmetic

- Exclusive: not in the Sup Shop, the Gem Shop or any bundle. The only way to get it is
  linking. Its look is up to the game update; it must be an original design.
- Shows on other players like any other cosmetic.

## Errors

- No answer, timeout (use 10 s) or HTTP 5xx: `CAN'T REACH DISCORD RIGHT NOW, TRY AGAIN`.
- Any failure while `LINK_API_BASE` still holds the placeholder: `LINKING ISN'T READY YET`.
- HTTP 400 means the game sent a bad player ID: that's a bug in the game.
- Status checks that fail just try again next time; don't show an error for each one.

## Notes

- HTTPS only; plain JSON; no keys or tokens in the game.
- Godot: `HTTPRequest` node. Unity: `UnityWebRequest` (`UnityWebRequest.Post` with a raw
  JSON body and `Content-Type: application/json`).
- The server is free Cloudflare Workers; don't ask more often than every 3 seconds.
