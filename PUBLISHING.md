# Publishing Bear the Truth

This repository is public. Add only final episodes cleared for public release.

## Enable free hosting

Under **Settings → Pages**, select **Deploy from a branch**, choose **main** and **/(root)**, and select **Save**.

- [Podcast player](https://mraiwalmsley.github.io/bearthetruth_podcast/)
- [RSS feed](https://mraiwalmsley.github.io/bearthetruth_podcast/feed.xml)

## Normal path

The Apps Script in [Code.gs](apps-script/Code.gs) reads the finished news edition, asks Gemini for the Ludo recording, and queues it here. It does not save that recording to Google Drive.

A free GitHub Action converts the queued audio to a small MP3, adds it to `feed.xml`, and removes the queue file. The WAV is not stored in the repository or in Drive.

Drive is used only if GitHub rejects the queue. The fallback copy stays private. Publication requires a matching live MP3 and RSS enclosure. Existing recordings are retried without requesting more speech.

## Updating the scheduled publisher

In the existing podcast Apps Script project, back up Code.gs and merge the matching repository version. Preserve the existing script properties and scheduledPodcastBriefing trigger. Do not add PodcastPublisher.gs alongside Code.gs as it duplicates declarations. Run releaseStoredBriefing to check pending recordings without generating audio.

Both editions accept WAV files up to 24 MB. Upload failures appear in Audio_Log column L. Five fallback uploads use increasing delays. After checking the cause, clear the matching PUBLISH_YYYY-MM-DD_morning or evening script property to reset that edition. A delayed QUEUED row keeps checking the feed. Inspect the Publish briefing and Pages jobs if it stays pending. Never reset a generated recording to an empty state.

The GitHub job retries each queued file three times, retains failed pointers and checks for pending work four times daily. The local tests take a 190-second WAV path as their sole argument. Run node tests/publication.cjs and python -B tests/publish.py from the repository root. No tests upload audio.

## Manual MP3

`publishApprovedPodcastEpisode` still accepts a finished MP3 if `PODCAST_APPROVED_EPISODE` is set. That older path is not used for the daily briefing.
