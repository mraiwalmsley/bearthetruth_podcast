# Publishing Bear the Truth

This repository is public. Add only final episodes cleared for public release.

## Enable free hosting

Under **Settings → Pages**, select **Deploy from a branch**, choose **main** and **/(root)**, and select **Save**.

- [Podcast player](https://mraiwalmsley.github.io/bearthetruth_podcast/)
- [RSS feed](https://mraiwalmsley.github.io/bearthetruth_podcast/feed.xml)

## Add an episode

Upload the finished MP3 at `episodes/YYYY-MM-DD-morning.mp3` or `episodes/YYYY-MM-DD-evening.mp3`. Add one `<item>` to the `<channel>` in `feed.xml`. Use the title, public summary, actual publication timestamp in RFC 822 format, stable episode GUID, and an enclosure with the public MP3 URL, exact byte length, and type `audio/mpeg`. Keep the GUID when correcting an episode description.

After Pages deploys, open the player and check that the episode plays. Keep portfolio data and credentials in their current private locations.
