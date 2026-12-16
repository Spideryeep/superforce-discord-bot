#!/usr/bin/env python3
"""Superforce VR Discord bot: posts one update folder to Discord through webhooks.

An update folder looks like this (see README.md):

    updates/<name>/
        update-log.md      -> posted in #update-log (put @everyone in it to ping)
        caption.txt        -> optional text above the leak pictures
        *.png / *.jpg ...  -> posted in #sneak-peeks, up to 10 per message
        leaks/*.png ...    -> leak pictures can also sit in a leaks/ subfolder

Webhook links come from two environment variables (repo secrets):
    DISCORD_UPDATES_WEBHOOK  (#update-log)
    DISCORD_LEAKS_WEBHOOK    (#sneak-peeks)

Usage:  python3 post_update.py <folder> [<folder> ...]
        add --dry-run to print what would be posted without sending anything.
"""

import io
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid

MAX_TEXT = 2000                 # Discord's limit for one message's text
MAX_FILES = 10                  # Discord's limit for files in one message
MAX_BATCH_BYTES = 9 * 1024 * 1024   # stay under the 10 MB upload limit
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
LOG_NAMES = ("update-log.md", "update-log.txt", "update_log.md", "update_log.txt")
BOT_NAME = "Superforce Bot"
USER_AGENT = "SuperforceDiscordBot (github-actions, 1.0)"


def log(msg):
    print(msg, flush=True)


# ---------- reading a folder ----------

def read_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read().strip()


def find_log(folder):
    for name in LOG_NAMES:
        p = os.path.join(folder, name)
        if os.path.isfile(p):
            return p
    return None


def find_images(folder):
    found = []
    for sub in ("", "leaks"):
        d = os.path.join(folder, sub) if sub else folder
        if not os.path.isdir(d):
            continue
        for name in os.listdir(d):
            p = os.path.join(d, name)
            if os.path.isfile(p) and os.path.splitext(name)[1].lower() in IMAGE_EXT:
                found.append(p)
    return sorted(found, key=lambda p: natural_key(os.path.basename(p)))


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def caption_from_name(path):
    stem = os.path.splitext(os.path.basename(path))[0]
    stem = re.sub(r"^[\d_\-\s]+", "", stem)       # drop "89-" style numbers
    words = re.sub(r"[-_]+", " ", stem).strip()
    return words[:1].upper() + words[1:] if words else ""


def folder_title(folder):
    name = os.path.basename(os.path.normpath(folder))
    return re.sub(r"[-_]+", " ", name).strip()


# ---------- splitting long text ----------

def split_text(text, limit=MAX_TEXT):
    """Split on line breaks so each piece fits in one Discord message."""
    pieces, cur = [], ""
    for line in text.splitlines(keepends=True):
        while len(line) > limit:                 # one giant line: hard cut
            if cur:
                pieces.append(cur)
                cur = ""
            pieces.append(line[:limit])
            line = line[limit:]
        if len(cur) + len(line) > limit:
            pieces.append(cur)
            cur = ""
        cur += line
    if cur.strip():
        pieces.append(cur)
    return [p.rstrip("\n") for p in pieces if p.strip()]


# ---------- images ----------

def shrink_if_needed(path):
    """Return (filename, bytes). Big pictures are turned into smaller JPEGs."""
    data = open(path, "rb").read()
    name = os.path.basename(path)
    if len(data) <= MAX_BATCH_BYTES:
        return name, data
    try:
        from PIL import Image
    except ImportError:
        log(f"  ! {name} is {len(data)//1024} KB, too big for Discord and Pillow is missing, skipped")
        return None, None
    img = Image.open(io.BytesIO(data)).convert("RGB")
    quality, scale = 88, 1.0
    while True:
        w, h = int(img.width * scale), int(img.height * scale)
        out = io.BytesIO()
        img.resize((w, h)).save(out, "JPEG", quality=quality, optimize=True)
        if out.tell() <= MAX_BATCH_BYTES or scale < 0.2:
            break
        scale *= 0.8
    new_name = os.path.splitext(name)[0] + ".jpg"
    log(f"  shrank {name} from {len(data)//1024} KB to {out.tell()//1024} KB")
    return new_name, out.getvalue()


def batch_images(paths):
    batches, cur, cur_bytes = [], [], 0
    for p in paths:
        name, data = shrink_if_needed(p)
        if data is None:
            continue
        if cur and (len(cur) >= MAX_FILES or cur_bytes + len(data) > MAX_BATCH_BYTES):
            batches.append(cur)
            cur, cur_bytes = [], 0
        cur.append((p, name, data))
        cur_bytes += len(data)
    if cur:
        batches.append(cur)
    return batches


# ---------- sending ----------

def send(webhook, content, files=(), dry_run=False):
    payload = {
        "content": content,
        "username": BOT_NAME,
        # only @everyone / @here pings; a ping happens only if the text says @everyone
        "allowed_mentions": {"parse": ["everyone"]},
    }
    if files:
        payload["attachments"] = [{"id": i, "filename": n} for i, (_, n, _) in enumerate(files)]
    if dry_run:
        log("  [dry run] would send: " + json.dumps(
            {"content": content, "files": [n for _, n, _ in files]}, ensure_ascii=False))
        return

    boundary = "----superforce" + uuid.uuid4().hex
    body = io.BytesIO()

    def part(headers, data):
        body.write(f"--{boundary}\r\n".encode())
        for k, v in headers.items():
            body.write(f"{k}: {v}\r\n".encode())
        body.write(b"\r\n")
        body.write(data)
        body.write(b"\r\n")

    part({"Content-Disposition": 'form-data; name="payload_json"',
          "Content-Type": "application/json"},
         json.dumps(payload).encode("utf-8"))
    for i, (_, name, data) in enumerate(files):
        ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
        part({"Content-Disposition": f'form-data; name="files[{i}]"; filename="{name}"',
              "Content-Type": ctype}, data)
    body.write(f"--{boundary}--\r\n".encode())
    raw = body.getvalue()

    url = webhook + ("&" if "?" in webhook else "?") + "wait=true"
    for attempt in range(6):
        req = urllib.request.Request(url, data=raw, method="POST", headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "User-Agent": USER_AGENT,
        })
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                r.read()
            time.sleep(1.0)          # be gentle with Discord's rate limit
            return
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            if e.code == 429:
                try:
                    wait = float(json.loads(text).get("retry_after", 2))
                except ValueError:
                    wait = 2.0
                log(f"  Discord says slow down, waiting {wait:.1f}s")
                time.sleep(wait + 0.5)
                continue
            if e.code >= 500 and attempt < 5:
                time.sleep(3)
                continue
            raise SystemExit(f"Discord refused the post (HTTP {e.code}): {text[:500]}")
        except urllib.error.URLError as e:
            if attempt < 5:
                time.sleep(3)
                continue
            raise SystemExit(f"Could not reach Discord: {e}")
    raise SystemExit("Discord kept saying slow down, gave up")


# ---------- one folder ----------

def post_folder(folder, updates_hook, leaks_hook, dry_run):
    if not os.path.isdir(folder):
        raise SystemExit(f"No such folder: {folder}")
    log(f"== {folder}")
    posted = False

    log_path = find_log(folder)
    if log_path:
        text = read_text(log_path)
        if not updates_hook:
            log("  ! DISCORD_UPDATES_WEBHOOK secret is missing, update log not posted")
        elif text:
            pieces = split_text(text)
            log(f"  update log: {len(pieces)} message(s) to #update-log")
            for piece in pieces:
                send(updates_hook, piece, dry_run=dry_run)
            posted = True

    images = find_images(folder)
    if images:
        if not leaks_hook:
            log("  ! DISCORD_LEAKS_WEBHOOK secret is missing, leak pictures not posted")
        else:
            cap_path = os.path.join(folder, "caption.txt")
            header = read_text(cap_path) if os.path.isfile(cap_path) else \
                f"**Leaks: {folder_title(folder)}**"
            batches = batch_images(images)
            log(f"  leaks: {len(images)} picture(s) in {len(batches)} message(s) to #sneak-peeks")
            for n, batch in enumerate(batches):
                lines = [header] if n == 0 else []
                for p, _, _ in batch:
                    c = caption_from_name(p)
                    if c:
                        lines.append(f"- {c}")
                content = "\n".join(lines)
                if len(content) > MAX_TEXT:
                    content = content[:MAX_TEXT - 1] + "…"
                send(leaks_hook, content, batch, dry_run=dry_run)
            posted = True

    if not log_path and not images:
        log("  nothing to post here (no update-log.md and no pictures)")
    return posted


def main(argv):
    dry_run = "--dry-run" in argv
    folders = [a for a in argv if a != "--dry-run"]
    if not folders:
        print(__doc__)
        return 1
    updates_hook = os.environ.get("DISCORD_UPDATES_WEBHOOK", "").strip()
    leaks_hook = os.environ.get("DISCORD_LEAKS_WEBHOOK", "").strip()
    if not dry_run and not updates_hook and not leaks_hook:
        log("No webhook secrets are set yet (DISCORD_UPDATES_WEBHOOK, DISCORD_LEAKS_WEBHOOK).")
        log("Nothing was posted. See README.md for the setup steps.")
        return 0
    for f in folders:
        post_folder(f, updates_hook, leaks_hook, dry_run)
    log("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
