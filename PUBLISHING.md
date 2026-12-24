# Publishing Bear the Truth

This repository is public. Add only final episodes cleared for public release.

## Enable free hosting

Under **Settings → Pages**, select **Deploy from a branch**, choose **main** and **/(root)**, and select **Save**.

- [Podcast player](https://mraiwalmsley.github.io/bearthetruth_podcast/)
- [RSS feed](https://mraiwalmsley.github.io/bearthetruth_podcast/feed.xml)

## Add an episode

Upload the finished MP3 at `episodes/YYYY-MM-DD-morning.mp3` or `episodes/YYYY-MM-DD-evening.mp3`. Add one `<item>` to the `<channel>` in `feed.xml`. Use the title, public summary, actual publication timestamp in RFC 822 format, stable episode GUID, and an enclosure with the public MP3 URL, exact byte length, and type `audio/mpeg`. Keep the GUID when correcting an episode description.

After Pages deploys, open the player and check that the episode plays. Keep portfolio data and credentials in their current private locations.

## Publish from Apps Script

Copy [PodcastPublisher.gs](apps-script/PodcastPublisher.gs) into a dedicated owner-only Google Apps Script project. In **Project Settings → Script properties**, add `PODCAST_GITHUB_TOKEN` using a fine-grained GitHub token selected for this repository only, with **Contents: Read and write**. Keep the token in Script Properties.

After reviewing a finished MP3 in Drive, set `PODCAST_APPROVED_EPISODE` to JSON with this shape (use the real Drive file ID and episode details):

```json
{
  "date": "2026-12-24",
  "edition": "evening",
  "fileId": "REPLACE_WITH_DRIVE_FILE_ID",
  "title": "24 December · UK Evening Briefing",
  "description": "A short public episode summary."
}
```

Run `publishApprovedPodcastEpisode` for the first publication. Watch the Apps Script execution log and verify the deployment in GitHub Pages. To poll for approved episodes, run `installApprovedPodcastPublisher` once. It creates one 15-minute Apps Script trigger. A successful commit clears the approval property. The simultaneous MP3 and RSS commit prevents an RSS entry from pointing to a missing upload. A competing branch edit blocks the write and leaves the approval available for the next attempt.

This publisher handles finished MP3s. It does not call Gemini, convert WAV to MP3, or automatically approve material for public release. The Gemini narration and review workflow can hand prepared audio to this step after verification.
