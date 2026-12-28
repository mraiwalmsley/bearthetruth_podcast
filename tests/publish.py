"""Exercise both editions with a local WAV and an isolated feed."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location("publish", ".github/scripts/publish_queue.py")
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
with tempfile.TemporaryDirectory() as directory:
    os.environ["PODCAST_LOCAL_WAV"] = sys.argv[1]
    os.environ["RUNNER_TEMP"] = directory
    p.ROOT = Path(directory)
    p.QUEUE = p.ROOT / "queue"
    p.QUEUE.mkdir()
    p.EPISODES = p.ROOT / "episodes"
    p.FEED = p.ROOT / "feed.xml"
    p.FEED.write_text('<rss xmlns:itunes="urn:itunes"><channel>\n  </channel></rss>')
    p.time.sleep = lambda _: None
    bad = p.QUEUE / "0.json"
    bad.write_text("{}")
    for repeat in range(2):
        for edition in ("morning", "evening"):
            (p.QUEUE / f"2026-12-28-{edition}.json").write_text(json.dumps(dict(
                date="2026-12-28", edition=edition, title=edition, description="A & B", wavBlob="a"*40)))
        p.main()
        assert len(ET.parse(p.FEED).findall("./channel/item")) == 2
        assert list(p.QUEUE.iterdir()) == [bad]
        assert (p.ROOT / "podcast-failed").exists()
