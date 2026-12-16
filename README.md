# Superforce Bot (Discord)

A free bot that runs on GitHub, for both Superforce VR games (Godot and Unity).
When a new update folder is pushed to `updates/`, GitHub posts:

- the **update log** in **#update-log** (it pings everyone when the log says `@everyone`)
- the **leak pictures** in **#sneak-peeks** (up to 10 pictures per message)

Nothing has to stay switched on. It runs for a few seconds on GitHub's computers
and never touches the game code.

This repo is public, so anything pushed here (update logs and leak pictures) can be
seen on GitHub before it posts. The webhook secrets stay hidden either way.

## One-time setup (Leo, on your phone)

Do this once. The webhook links are like passwords: paste them only into GitHub's
secrets, never into a chat.

**1. Make the #update-log webhook in Discord**

```
Discord app > your server > long-press #update-log > Edit Channel > Integrations > Webhooks > New Webhook > tap it > name it Superforce Bot > Copy Webhook URL
```

**2. Save it in GitHub as a secret**

```
github.com/Spideryeep/superforce-discord-bot > Settings > Secrets and variables > Actions > New repository secret
```

Name:

```
DISCORD_UPDATES_WEBHOOK
```

Secret: paste the link you copied, then tap **Add secret**.

**3. Same again for #sneak-peeks**

Make a webhook in #sneak-peeks the same way, then add a second secret named:

```
DISCORD_LEAKS_WEBHOOK
```

**4. Test it** (posts a short test message and the logo)

```
github.com/Spideryeep/superforce-discord-bot > Actions > Post to Discord > Run workflow > folder: examples/bot-test > Run workflow
```

If the GitHub website hides the Settings tab on your phone, switch the browser to
"Desktop site".

## Adding an update (for Claude sessions)

1. Make a new folder in `updates/`, named after the game and version, with
   no spaces or odd characters, like `unity-0.23.20` or `godot-0.22.52`.
   For a sneak peek while an update is still being made, use a name like
   `godot-0.22.52-sneak-peek-1`.
2. Put these in it:
   - `update-log.md`: the update log, written for Discord, with `@everyone` in it.
     Long logs are split into several messages at line breaks (2000 characters each),
     so `@everyone` belongs near the top. Leave this file out for a sneak peek
     with pictures only.
   - the leak pictures (`.png`, `.jpg`, `.gif` or `.webp`), directly in the folder
     or in a `leaks/` subfolder. They post in name order, so number them
     (`01-...png`). The caption under each one comes from its file name:
     `89-quicksand-swallows-the-street.png` shows as "Quicksand swallows the street".
     Pictures over 9 MB are turned into smaller JPEGs.
   - `caption.txt` (optional): the line above the pictures. Without it the line is
     "Leaks: <folder name>". Put `@everyone` in it if the pictures should ping too.
3. Commit the folder and push it to `main`. Only new folders post, and each folder
   posts once: editing a folder later doesn't post it again. To post a folder again
   on purpose, run **Post to Discord** from the Actions tab with its folder name,
   like `updates/unity-0.23.20`.
4. Check the run in the Actions tab. If a webhook secret is missing, the run says so
   and posts nothing to that channel.

Update log template:

```
@everyone **Superforce VR (Unity) 0.23.20 is out!**

**New powers**
- Quicksand: ...

**Fixes**
- ...
```

Try a folder without posting anything:

```
python3 tools/post_update.py --dry-run examples/bot-test
```
