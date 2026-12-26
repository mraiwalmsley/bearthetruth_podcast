# Publishing Bear the Truth

This repository is public. Add only final episodes cleared for public release.

## Enable free hosting

Under **Settings → Pages**, select **Deploy from a branch**, choose **main** and **/(root)**, and select **Save**.

- [Podcast player](https://mraiwalmsley.github.io/bearthetruth_podcast/)
- [RSS feed](https://mraiwalmsley.github.io/bearthetruth_podcast/feed.xml)

## Normal path

The Apps Script in [Code.gs](apps-script/Code.gs) reads the finished news edition, asks Gemini for the Ludo recording, and queues it here. It does not save that recording to Google Drive.

A free GitHub Action converts the queued audio to a small MP3, adds it to `feed.xml`, and removes the queue file. The WAV is not stored in the repository or in Drive.

Drive is used only if GitHub rejects the queue. That one copy is deleted after the public MP3 link is confirmed.

## Manual MP3

`publishApprovedPodcastEpisode` still accepts a finished MP3 if `PODCAST_APPROVED_EPISODE` is set. That older path is not used for the daily briefing.
