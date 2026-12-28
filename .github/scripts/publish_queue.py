#!/usr/bin/env python3
"""Turn a queued private WAV pointer into a public MP3 and RSS item.

The WAV itself is never stored in the repository. The queue file only
holds a Git blob id, which this job reads, converts, and leaves unreferenced.
"""

import base64
import json
import os
import re
import subprocess
import time
import tempfile
from datetime import datetime
from zoneinfo import ZoneInfo
from xml.sax.saxutils import escape
import xml.etree.ElementTree as ET
import urllib.request
from email.utils import formatdate
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
QUEUE = ROOT / "queue"
EPISODES = ROOT / "episodes"
FEED = ROOT / "feed.xml"
SITE = "https://mraiwalmsley.github.io/bearthetruth_podcast/"
REPO = os.environ.get("PODCAST_REPO", "mraiwalmsley/bearthetruth_podcast")


def xml_escape(value):
    return escape(str(value))


def valid_meta(meta):
    if not isinstance(meta, dict):
        return False
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", meta.get("date", "")):
        return False
    if meta.get("edition") not in ("morning", "evening"):
        return False
    if not re.fullmatch(r"[a-f0-9]{40}", meta.get("wavBlob", "")):
        return False
    title = meta.get("title", "")
    description = meta.get("description", "")
    if not isinstance(title, str) or not title.strip() or len(title) > 150:
        return False
    if not isinstance(description, str) or not description.strip() or len(description) > 600:
        return False
    return True


def download_blob(sha):
    local = os.environ.get("PODCAST_LOCAL_WAV")
    if local:
        return Path(local).read_bytes()
    token = os.environ["GITHUB_TOKEN"]
    request = urllib.request.Request(
        f"https://api.github.com/repos/{REPO}/git/blobs/{sha}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "bearthetruth-publisher",
        },
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        payload = json.load(response)
    if payload.get("encoding") != "base64":
        raise SystemExit("Unexpected blob encoding")
    return base64.b64decode(payload["content"])


def valid_mp3(data):
    return (
        1000 <= len(data) <= 5000000
        and (data.startswith(b"ID3") or data[0] == 0xFF)
    )


def convert(wav_bytes, destination):
    if wav_bytes[:4] != b"RIFF" or wav_bytes[8:12] != b"WAVE":
        raise SystemExit("Queued audio is not a WAV")
    source = destination.with_suffix(".wav")
    source.write_bytes(wav_bytes)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(source),
                "-ac", "1", "-ar", "24000",
                "-c:a", "libmp3lame", "-b:a", "64k",
                str(destination),
            ],
            check=True,
            capture_output=True,
        )
    finally:
        source.unlink(missing_ok=True)
    data = destination.read_bytes()
    if not valid_mp3(data):
        destination.unlink(missing_ok=True)
        raise SystemExit("MP3 failed validation")
    probe = subprocess.run(
        ["ffmpeg", "-i", str(destination), "-f", "null", "-"],
        capture_output=True,
        text=True,
    )
    match = re.search(r"Duration:\s+(\d+):(\d+):(\d+)", probe.stderr)
    if probe.returncode or not match:
        destination.unlink(missing_ok=True)
        raise SystemExit("MP3 duration could not be read")
    hours, minutes, secs = (int(part) for part in match.groups())
    return hours * 3600 + minutes * 60 + secs


def insert_item(xml, item, guid):
    if guid in xml:
        return xml
    marker = "    <item>"
    if marker in xml:
        return xml.replace(marker, item + "\n" + marker, 1)
    return xml.replace("  </channel>", item + "\n  </channel>", 1)


def item_xml(meta, episode_path, size, seconds):
    url = SITE + episode_path
    # A delayed upload must never supersede a more recent edition.
    hour = 8 if meta["edition"] == "morning" else 21
    slot = datetime.fromisoformat(meta["date"]).replace(hour=hour, tzinfo=ZoneInfo("Europe/London"))
    minutes, secs = divmod(max(seconds, 0), 60)
    return (
        "    <item>\n"
        f"      <title>{xml_escape(meta['title'].strip())}</title>\n"
        f"      <description>{xml_escape(meta['description'].strip())}</description>\n"
        f"      <guid isPermaLink=\"false\">{xml_escape(url)}</guid>\n"
        f"      <pubDate>{formatdate(slot.timestamp(), usegmt=True)}</pubDate>\n"
        f"      <itunes:duration>{minutes}:{secs:02d}</itunes:duration>\n"
        f"      <enclosure url=\"{xml_escape(url)}\" length=\"{size}\" "
        "type=\"audio/mpeg\" />\n"
        "    </item>"
    )


def main():
    files = sorted(QUEUE.glob("*.json")) if QUEUE.exists() else []
    if not files:
        print("No queued briefings.")
        return
    for path in files:
        for attempt in range(1, 4):
            try:
                publish_one(path)
                break
            except (Exception, SystemExit) as exc:
                print(f"::warning::Publication attempt {attempt} for {path.name}: {type(exc).__name__}")
                if attempt < 3:
                    time.sleep(5 * attempt)
                else:
                    print(f"::error::Retaining {path.name} for recovery")
                    Path(os.environ.get("RUNNER_TEMP", "/tmp"), "podcast-failed").touch()


def publish_one(path):
    xml = FEED.read_text(encoding="utf-8")
    meta = json.loads(path.read_text(encoding="utf-8"))
    if not valid_meta(meta) or path.name != f"{meta['date']}-{meta['edition']}.json":
        raise SystemExit(f"Invalid queue file: {path.name}")
    episode = f"episodes/{meta['date']}-{meta['edition']}.mp3"
    guid = SITE + episode
    destination = ROOT / episode
    if guid in xml and destination.exists():
        path.unlink()
        print(f"Already published: {episode}")
        return
    wav = download_blob(meta["wavBlob"])
    EPISODES.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        candidate = Path(temp) / destination.name
        seconds = convert(wav, candidate)
        if seconds <= 0:
            raise ValueError("Empty recording")
        size = candidate.stat().st_size
        xml = insert_item(xml, item_xml(meta, episode, size, seconds), guid)
        matches = [e for e in ET.fromstring(xml).iter("enclosure") if e.get("url") == guid]
        if len(matches) != 1 or matches[0].get("length") != str(size):
            raise ValueError("Inconsistent RSS enclosure")
        updated = Path(temp) / "feed.xml"
        updated.write_text(xml, encoding="utf-8")
        candidate.replace(destination)
        updated.replace(FEED)
    path.unlink()
    print(f"Prepared {episode} ({seconds}s, {destination.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
