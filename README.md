# Bear the Truth podcast

## Existing daily briefing

The podcast uses the native **Bear the Truth Podcast Publisher.** Google Apps Script project and its existing `scheduledPodcastBriefing` 15-minute trigger. Its Ludo recording is delivered through the existing morning/evening episode path, player and RSS feed. UK morning processing runs 08:15–12:00 London time (exclusive of 12:00); evening processing runs 21:30–23:59. Non-Saturday-morning editions still use `News_Feed` and the existing `Briefing_Status` readiness gate. No new account, service, subscription, API key or trigger is needed.

## Saturday weekend research edition

On Saturdays, the same morning edition instead reads the dated High-Conviction Growth Stock research written by the existing Gemini scheduled action to `Gemini_Stock_News_Feed`:

- `Reports!A:E`: exactly one report with the current London date and session `High-Conviction Growth Stock`.
- `ideas!A:X`: three to five unique, matching exact listings from that same date and session, with complete public moat, sales-growth, order/backlog information and original-source URLs.
- The two tables must use their existing headers. Each exact listing and its individual source link(s) must match the report; missing, duplicate, stale or mismatched rows leave the episode waiting. This checks the saved receipts and their structure, not independent correctness of stock research.
- The spoken transcript uses the stored public fields (including explicitly labelled historical reference prices, forecasts and scores, when space permits). It excludes the buy/sell target columns, private holdings, raw URLs and personal details. No additional research-model call is used.

The edition keeps the normal `UK Morning` session, `morning` suffix and single dated episode ID. Its display title adds “Weekend Research”. The Sunday and evening routes are unaffected. A missing Saturday report is never replaced by last week's research: there is no TTS request or retry expenditure until the current report passes the gate. If no complete data arrives within the normal Saturday window, check the schedule and source tables; do not create duplicate triggers or manually generate a historical episode.

## Diagnostics and lifecycle

1. Review the existing Apps Script project and confirm its current source/trigger before any installation. Installing the reviewed `apps-script/Code.gs` does not require reinstalling or changing the trigger or Script Properties.
2. Select and run `previewWeekendResearchBriefing` in Apps Script. It reads the latest Saturday (including today when appropriate) and logs PASS with the date, number of issuers, exact listings and word count, or WAIT if incomplete. This diagnostic makes no TTS request, sheet write, upload or publication. For the 26 December 2026 research sample, four exact listings and roughly 736 words are expected.
3. Before installing a change, run the independent offline Node regression from the repository root: `node apps-script/weekend-research.test.cjs`. It uses synthetic/public-field fixtures and mocks only, with no network or credentials.
4. The existing `Audio_Log` stores the date/session, status, count and recording metadata. January and future Saturday recordings use the existing one-per-date-and-edition protections: Audio_Log, live MP3/RSS checks and the GitHub queue check. The existing morning attempt key and retry limit remain in place. A successfully generated WAV is not regenerated to repair publication.
5. The native worker normally queues `queue/YYYY-MM-DD-morning.json` with the WAV blob; the existing **Publish briefing** GitHub workflow converts and publishes the MP3 to `episodes/YYYY-MM-DD-morning.mp3` and updates `feed.xml`. If handover fails, the existing private Drive folder holds a WAV fallback for recovery and Audio_Log records it. The deterministic Saturday title and description are preserved on recovery. Never share private recording/folder links publicly, copy Script Properties into source, or upload another recording for a date just to force a refresh.

## Repository and rollback

The `Publish briefing` workflow is configured for pushes to `main` changing `queue/*.json`, existing scheduled reconciliation runs and manual dispatch. Source/README-only pushes do not satisfy its push filter. Normal Pages publishing may still build after changes on main. Do not dispatch the podcast workflow to test a source change; use the offline test and read-only preview instead.

If the Saturday route has to be rolled back, restore `apps-script/Code.gs` from the pre-weekend baseline commit `947749c38cc248bb64f498e2d3fbfe143bf0232f` in the **existing installed Apps Script project**, then review/revert the source change in GitHub if applicable. Keep the trigger, Script Properties, Audio_Log, queued recordings, fallback Drive recordings and published episodes intact. Re-run the existing non-publishing setup checks; never clear attempt counters or manufacture a replacement episode as part of rollback.
