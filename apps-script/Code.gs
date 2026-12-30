const PODCAST_REPO = 'mraiwalmsley/bearthetruth_podcast';
const PODCAST_BRANCH = 'main';
const PODCAST_SITE = 'https://mraiwalmsley.github.io/bearthetruth_podcast/';
const NEWS_SHEET_ID = '1BSAEYOtako_GY23ekqb6g9gWfElFOBywbMU1J2zJc7c';
const PODCAST_MODEL = 'gemini-3.8-flash-tts';
const PODCAST_VOICE = 'Ludo';
const PODCAST_TZ = 'Europe/London';
const PODCAST_MAX_ATTEMPTS = 2;
// 24 MB becomes 32 MB in base64, below the 50 MB Apps Script POST limit.
// At 24 kHz mono PCM16 this is 500 seconds, about 4 MB at 64 kbps.
const PODCAST_WAV_LIMIT = 24000000;
const PODCAST_UPLOAD_ATTEMPTS = 5;


// ==================================================
// AUTOMATIC AUDIO SCHEDULE
// ==================================================

function scheduledPodcastBriefing() {
  try {
    handoverPrivateRecordings_();
  } catch (error) {
    console.log('Recording handover failed: ' + error.message);
  }

  const time = Utilities.formatDate(
    new Date(), PODCAST_TZ, 'HHmm'
  );

  const morning = time >= '0815' && time < '1200';
  const evening = time >= '2130' && time <= '2359';

  if (morning || evening) {
    generatePrivateNewsBriefing();
  }
}

function installPodcastAudioSchedule() {
  const handler = 'scheduledPodcastBriefing';

  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === handler)
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger(handler)
    .timeBased()
    .everyMinutes(15)
    .create();

  console.log('Podcast audio schedule installed.');
}

// Reconcile existing audio only. Never spend another TTS request.
function releaseStoredBriefing() {
  handoverPrivateRecordings_();
}

// ==================================================
// GENERATE PRIVATE NEWS BRIEFING
// ==================================================

function generatePrivateNewsBriefing() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(1000)) return;

  const now = new Date();
  const date = Utilities.formatDate(
    now, PODCAST_TZ, 'yyyy-MM-dd'
  );

  const hour = Number(
    Utilities.formatDate(now, PODCAST_TZ, 'H')
  );

  const edition = hour >= 21 ? 'evening' : 'morning';
  const session = edition === 'evening'
    ? 'UK Evening'
    : 'UK Morning';

  const props = PropertiesService.getScriptProperties();
  const attemptKey = 'PODCAST_ATTEMPTS_' + edition;

  try {
    const key = props.getProperty('GEMINI_API_KEY');

    if (!key) {
      throw new Error('Missing Gemini API key.');
    }

    if (
      podcastLogStatus_(date, session) === 'GENERATED' ||
      podcastLogStatus_(date, session) === 'QUEUED' ||
      podcastLogStatus_(date, session) === 'PUBLISHED' ||
      podcastMp3Live_(date, edition) ||
      queueFileExists_(date, edition)
    ) {
      console.log('Already generated: ' + date + ' ' + session);
      return;
    }

    const ss = SpreadsheetApp.openById(NEWS_SHEET_ID);
    let stories, transcript;
    if (isWeekendResearchMorning_(date, session)) {
      const plan = readWeekendResearch_(ss, date, session);
      if (!plan) {
        console.log('Waiting: Saturday growth research not ready.');
        return;
      }
      stories = plan.companies;
      transcript = plan.transcript;
    } else {
      const sheet = ss.getSheetByName('News_Feed');
      const rows = sheet.getDataRange().getDisplayValues();
      const headers = rows.shift();

      const col = name => {
        const i = headers.indexOf(name);

        if (i === -1) {
          throw new Error('Missing column: ' + name);
        }

        return i;
      };

      stories = rows.filter(row =>
        row[col('Date')].trim() === date &&
        row[col('Session')].trim() === session
      );

      // Wait until Gemini confirms the edition is complete.
      if (!podcastEditionReady_(date, session, stories.length)) {
        return;
      }

      const ids = stories.map(row => row[col('ID')].trim());

      if (ids.some(id => !id) ||
          new Set(ids).size !== ids.length) {
        throw new Error('Missing or duplicate article IDs.');
      }

      if (stories.some(row =>
        !row[col('Headline')].trim() ||
        !row[col('Summary')].trim()
      )) {
        throw new Error('Incomplete article.');
      }

      const day = Number(
        Utilities.formatDate(now, PODCAST_TZ, 'd')
      );

      const suffix = day >= 11 && day <= 13
        ? 'th'
        : ({1:'st', 2:'nd', 3:'rd'}[day % 10] || 'th');

      const month = Utilities.formatDate(
        now, PODCAST_TZ, 'MMMM'
      );

      transcript = [
        'Welcome to Bear the Truth.',
        'Here is your ' + edition +
          ' investment news briefing for the ' +
          day + suffix + ' of ' + month + '.',

        ...stories.map(row =>
          row[col('Headline')].trim().replace(/[.!?]+$/, '') +
          '.\n\n' +
          row[col('Summary')].trim()
        ),

        'That concludes your Bear the Truth briefing.',
        'Thank you for listening.'
      ].join('\n\n');
    }

    if (transcript.length > 12000) {
      throw new Error('Transcript exceeds length limit.');
    }

    // Maximum two audio API attempts per edition per day.
    let attempts = JSON.parse(
      props.getProperty(attemptKey) || '{}'
    );

    if (attempts.date !== date) {
      attempts = {date: date, count: 0};
    }

    if (attempts.count >= PODCAST_MAX_ATTEMPTS) {
      console.log('Audio retry limit reached.');
      return;
    }

    attempts.count += 1;

    props.setProperty(
      attemptKey, JSON.stringify(attempts)
    );

    const bytes = generatePodcastWav_(transcript, key);
    const copy = briefingCopy_(date, session);

    try {
      queuePodcastWav_(copy, bytes);
      logPodcastQueued_(date, session, stories.length, bytes);
      console.log('PASS: Briefing queued.');
      console.log('Stories: ' + stories.length);
      console.log('Not saved to Drive.');
    } catch (queueError) {
      const folderId = props.getProperty('PODCAST_FOLDER_ID');
      if (!folderId) throw queueError;
      const file = DriveApp.getFolderById(folderId).createFile(
        Utilities.newBlob(
          bytes,
          'audio/wav',
          'BearTheTruth-' + date + '-' + edition + '.wav'
        )
      );
      logPodcastAudio_(date, session, stories.length, file, bytes, queueError);
      console.log('GitHub queue failed. One private copy kept until it can be sent.');
      console.log(queueError.message);
    }

  } catch (error) {
    try {
      logPodcastError_(date, session);
    } catch (loggingError) {
      console.log('Unable to update Audio_Log.');
    }

    throw error;

  } finally {
    lock.releaseLock();
  }
}


// ==================================================
// SEND A FINISHED RECORDING TO THE PODCAST SITE
// ==================================================

function handoverPrivateRecordings_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;

  try {
    const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
      .getSheetByName('Audio_Log');
    if (!sheet) return;

    const rows = sheet.getDataRange().getDisplayValues();
    let waiting = 0;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const date = String(row[0] || '').trim();
      const session = String(row[1] || '').trim();
      const status = String(row[2] || '').trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      if (session !== 'UK Morning' && session !== 'UK Evening') continue;
      if (status !== 'GENERATED' && status !== 'QUEUED') continue;

      waiting += 1;
      const edition = session === 'UK Evening' ? 'evening' : 'morning';
      const driveId = String(row[6] || '').trim();
      const props = PropertiesService.getScriptProperties();
      const key = 'PUBLISH_' + date + '_' + edition;
      const state = JSON.parse(props.getProperty(key) || '{}');
      if (state.next > Date.now()) continue;
      try {
        const live = podcastMp3Live_(date, edition);
        if (live) {
          markPodcastRow_(row, 'PUBLISHED', driveId, live, '');
          props.deleteProperty(key);
          console.log('Published ' + live);
          continue;
        }
        // A consumed queue can precede Pages by several minutes. A queued
        // recording already has a Git blob. Never resynthesise it.
        if (queueFileExists_(date, edition) || status === 'QUEUED') {
          state.since = state.since || Date.now();
          const late = Date.now() - state.since >= 45 * 60000;
          const note = late ? 'Waiting for RSS and MP3. Check Publish briefing and Pages jobs.' : '';
          if (status !== 'QUEUED' || note !== String(row[11] || ''))
            markPodcastRow_(row, 'QUEUED', driveId, row[7], note);
          props.setProperty(key, JSON.stringify(state));
          continue;
        }
        if (!driveId) throw Error('Missing fallback recording');
        if (state.attempts >= PODCAST_UPLOAD_ATTEMPTS) continue;
        state.attempts = (state.attempts || 0) + 1;
        state.next = Date.now() + 900000 * Math.pow(2, state.attempts - 1);
        props.setProperty(key, JSON.stringify(state));
        sheet.getRange(i + 1, 12).setValue('Uploading stored WAV, attempt ' + state.attempts);
        SpreadsheetApp.flush();
        const file = DriveApp.getFileById(driveId);
        if (file.getName() !== 'BearTheTruth-' + date + '-' + edition + '.wav' ||
            file.getSize() !== Number(row[5])) throw Error('Recording identity or size mismatch');
        const bytes = file.getBlob().getBytes();
        validatePodcastWav_(bytes);
        if (podcastWavDuration_(bytes) !== Number(row[4])) throw Error('Duration mismatch');
        queuePodcastWav_(briefingCopy_(date, session), bytes);
        markPodcastRow_(row, 'QUEUED', driveId, row[7], '');
        props.setProperty(key, JSON.stringify({since:Date.now()}));
      } catch (error) {
        const prefix = state.attempts >= PODCAST_UPLOAD_ATTEMPTS ? 'Upload limit reached. ' : '';
        const reason = prefix + 'Publication: ' + podcastError_(error);
        console.error(date + ' ' + edition + ' ' + reason);
        sheet.getRange(i + 1, 12).setValue(reason);
      }
    }

    if (!waiting) console.log('No private recordings waiting.');
  } finally {
    lock.releaseLock();
  }
}

function briefingCopy_(date, session) {
  const edition = session === 'UK Evening' ? 'evening' : 'morning';
  // Same edition key, player and RSS route. No new weekend feed.
  const parts = date.split('-');
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const month = months[Number(parts[1]) - 1];
  const day = String(Number(parts[2]));
  const title = day + ' ' + month + ' ' + parts[0] + ' · ' + session + ' Briefing';
  let description = 'The ' + day + ' ' + month + ' ' + edition + ' briefing.';

  if (isWeekendResearchMorning_(date, session)) {
    return { date:date, edition:edition, session:session,
      title:title + ' — Weekend Research',
      description:'The weekly high-conviction growth research briefing for ' + day + ' ' + month +
        ', with company fundamentals, competitive advantages, sales and order books from the dated screen.' };
  }

  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('News_Feed');
  const rows = sheet.getDataRange().getDisplayValues();
  const headers = rows.shift();
  const dateCol = headers.indexOf('Date');
  const sessionCol = headers.indexOf('Session');
  const headlineCol = headers.indexOf('Headline');

  if (dateCol !== -1 && sessionCol !== -1 && headlineCol !== -1) {
    const headlines = rows
      .filter(row =>
        String(row[dateCol]).trim() === date &&
        String(row[sessionCol]).trim() === session
      )
      .map(row => String(row[headlineCol]).trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    if (headlines.length) {
      description = 'The ' + day + ' ' + month + ' ' + edition +
        ' briefing covers ' + headlines.join('; ') + '.';
    }
  }

  if (description.length > 500) {
    description = description.slice(0, 497) + '...';
  }
  if (!title.trim() || title.length > 150) {
    throw new Error('Episode title is invalid.');
  }
  return {date: date, edition: edition, session: session, title: title, description: description};
}

function queuePodcastWav_(meta, bytes) {
  if (!bytes || bytes.length < 1000 || bytes.length > PODCAST_WAV_LIMIT) {
    throw new Error('Recording is outside the queue size limit.');
  }

  const token = PropertiesService.getScriptProperties()
    .getProperty('PODCAST_GITHUB_TOKEN');
  if (!token) throw new Error('Set PODCAST_GITHUB_TOKEN in Script Properties.');

  const ref = podcastGit_(token, 'get', '/git/ref/heads/' + PODCAST_BRANCH);
  const parent = ref.object.sha;
  const commit = podcastGit_(token, 'get', '/git/commits/' + parent);
  const blob = podcastGit_(token, 'post', '/git/blobs', {
    encoding: 'base64',
    content: Utilities.base64Encode(bytes)
  });

  if (!blob.sha || !/^[a-f0-9]{40}$/.test(blob.sha)) {
    throw new Error('GitHub did not accept the audio.');
  }

  const tree = podcastGit_(token, 'post', '/git/trees', {
    base_tree: commit.tree.sha,
    tree: [{
      path: 'queue/' + meta.date + '-' + meta.edition + '.json',
      mode: '100644',
      type: 'blob',
      content: JSON.stringify({
        date: meta.date,
        edition: meta.edition,
        title: meta.title,
        description: meta.description,
        wavBlob: blob.sha
      })
    }]
  });

  const next = podcastGit_(token, 'post', '/git/commits', {
    message: 'Queue podcast ' + meta.date + ' ' + meta.edition,
    tree: tree.sha,
    parents: [parent]
  });

  podcastGit_(
    token, 'patch', '/git/refs/heads/' + PODCAST_BRANCH,
    {sha: next.sha, force: false}
  );
}

function queueFileExists_(date, edition) {
  const token = PropertiesService.getScriptProperties()
    .getProperty('PODCAST_GITHUB_TOKEN');
  if (!token) return false;

  const response = UrlFetchApp.fetch(
    'https://api.github.com/repos/' + PODCAST_REPO +
      '/contents/queue/' + date + '-' + edition + '.json?ref=' + PODCAST_BRANCH,
    {
      muteHttpExceptions: true,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    }
  );
  const code = response.getResponseCode();
  if (code !== 200 && code !== 404) throw Error('Queue check HTTP ' + code);
  return code === 200;
}

function podcastMp3Live_(date, edition) {
  const url = PODCAST_SITE + 'episodes/' + date + '-' + edition + '.mp3';
  const response = UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    followRedirects: true
  });
  if (response.getResponseCode() !== 200) return '';
  const bytes = response.getContent();
  if (!bytes || bytes.length < 1000 || bytes.length > 5000000) return '';
  if (!(bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) &&
      !((bytes[0] & 255) === 255 && (bytes[1] & 224) === 224)) return '';
  const rss = UrlFetchApp.fetch(PODCAST_SITE + 'feed.xml', {muteHttpExceptions:true});
  if (rss.getResponseCode() !== 200) throw Error('RSS HTTP ' + rss.getResponseCode());
  const channel = XmlService.parse(rss.getContentText()).getRootElement().getChild('channel');
  const matches = channel.getChildren('item').filter(item => {
    const enc = item.getChild('enclosure');
    return enc && enc.getAttribute('url')?.getValue() === url &&
      enc.getAttribute('type')?.getValue() === 'audio/mpeg' &&
      Number(enc.getAttribute('length')?.getValue()) === bytes.length &&
      !!item.getChildText('title') && Number.isFinite(Date.parse(item.getChildText('pubDate')));
  });
  return matches.length === 1 ? url : '';
}

function podcastLogStatus_(date, session) {
  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('Audio_Log');
  if (!sheet) return '';
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === date && rows[i][1] === session) {
      return String(rows[i][2] || '').trim();
    }
  }
  return '';
}

function markPodcastRow_(row, status, driveId, url, error) {
  writePodcastLog_([
    row[0],
    row[1],
    status,
    row[3],
    row[4],
    row[5],
    driveId,
    url,
    row[8] || PODCAST_VOICE,
    row[9] || PODCAST_MODEL,
    row[10] || Utilities.formatDate(
      new Date(), PODCAST_TZ, 'yyyy-MM-dd HH:mm:ss'
    ),
    error || ''
  ]);
}

function logPodcastQueued_(date, session, count, bytes) {
  writePodcastLog_([
    date,
    session,
    'QUEUED',
    count,
    podcastWavDuration_(bytes),
    bytes.length,
    '',
    '',
    PODCAST_VOICE,
    PODCAST_MODEL,
    Utilities.formatDate(
      new Date(), PODCAST_TZ, 'yyyy-MM-dd HH:mm:ss'
    ),
    ''
  ]);
}


// ==================================================
// GEMINI COMPLETION CHECK
// ==================================================

function podcastEditionReady_(date, session, count) {
  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('Briefing_Status');

  if (!sheet) {
    console.log('Waiting: Briefing_Status missing.');
    return false;
  }

  const rows = sheet.getDataRange().getDisplayValues();

  const matches = rows.slice(1).filter(row =>
    row[0].trim() === date &&
    row[1].trim() === session
  );

  if (matches.length !== 1) {
    console.log('Waiting: No unique completion record.');
    return false;
  }

  const record = matches[0];

  if (record[2].trim() !== 'READY') {
    console.log('Briefing status: ' + record[2]);
    return false;
  }

  if (Number(record[3]) !== count || count < 1) {
    console.log('Waiting: Article count mismatch.');
    return false;
  }

  if (!record[4].trim()) {
    console.log('Waiting: Completion time missing.');
    return false;
  }

  console.log('PASS: Edition ready. ' + count + ' stories.');
  return true;
}


// ==================================================
// GEMINI LUDO AUDIO
// ==================================================

function generatePodcastWav_(transcript, key) {
  const response = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    PODCAST_MODEL + ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: {'x-goog-api-key': key},
      muteHttpExceptions: true,
      payload: JSON.stringify({
        contents: [{
          parts: [{text: transcript}]
        }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: PODCAST_VOICE
              }
            }
          }
        }
      })
    }
  );

  if (response.getResponseCode() !== 200) {
    throw new Error(
      'Gemini HTTP ' + response.getResponseCode()
    );
  }

  const result = JSON.parse(response.getContentText());

  const audio = (
    result.candidates?.[0]?.content?.parts || []
  ).find(p => p.inlineData?.data)?.inlineData;

  if (!audio ||
      String(audio.mimeType).toLowerCase() !== 'audio/wav') {
    throw new Error('Expected WAV audio.');
  }

  const bytes = Utilities.base64Decode(audio.data);

  validatePodcastWav_(bytes);

  return bytes;
}

function validatePodcastWav_(bytes) {
  const signature = (offset, length) =>
    bytes.slice(offset, offset + length)
      .map(b => String.fromCharCode(b & 255))
      .join('');

  if (
    bytes.length < 1000 ||
    signature(0, 4) !== 'RIFF' ||
    signature(8, 4) !== 'WAVE' ||
    podcastWavDuration_(bytes) === ''
  ) {
    throw new Error('Invalid WAV recording.');
  }
}

function podcastWavDuration_(bytes) {
  const u32 = p =>
    (bytes[p] & 255) +
    (bytes[p + 1] & 255) * 256 +
    (bytes[p + 2] & 255) * 65536 +
    (bytes[p + 3] & 255) * 16777216;

  let byteRate = 0;
  let dataSize = 0;

  for (let p = 12; p + 8 <= bytes.length;) {
    const type = bytes.slice(p, p + 4)
      .map(b => String.fromCharCode(b & 255))
      .join('');

    const size = u32(p + 4);

    if (p + 8 + size > bytes.length) break;

    if (type === 'fmt ' && size >= 16) {
      byteRate = u32(p + 16);
    }

    if (type === 'data') {
      dataSize += size;
    }

    p += 8 + size + (size % 2);
  }

  return byteRate > 0 && dataSize > 0
    ? Math.round(dataSize / byteRate)
    : '';
}


// ==================================================
// PRIVATE PODCAST FOLDER
// ==================================================

function setupPodcastFolder() {
  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperty('PODCAST_FOLDER_ID');

  if (existing) {
    const folder = DriveApp.getFolderById(existing);
    console.log('Folder already exists: ' + folder.getUrl());
    return;
  }

  const folder = DriveApp.createFolder('BearTheTruth Podcast');

  props.setProperty('PODCAST_FOLDER_ID', folder.getId());

  console.log('PASS: Podcast folder created.');
  console.log(folder.getUrl());
}


// ==================================================
// AUDIO RECORDING LOG
// ==================================================

function setupPodcastAudioLog() {
  const ss = SpreadsheetApp.openById(NEWS_SHEET_ID);

  if (ss.getSheetByName('Audio_Log')) {
    console.log('Audio_Log already exists.');
    return;
  }

  const sheet = ss.insertSheet('Audio_Log');

  const headers = [
    'Date', 'Session', 'Status', 'Story_Count',
    'Duration_Seconds', 'File_Size_Bytes',
    'Drive_File_ID', 'Recording_URL',
    'Voice', 'Model', 'Generated_At', 'Error'
  ];

  sheet.getRange(1, 1, 1, headers.length)
    .setValues([headers])
    .setFontWeight('bold');

  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, headers.length);

  console.log('PASS: Audio_Log created.');
}

function podcastAlreadyLogged_(date, session, fileId) {
  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('Audio_Log');

  return sheet.getDataRange().getDisplayValues()
    .slice(1)
    .some(row =>
      row[0] === date &&
      row[1] === session &&
      row[2] === 'GENERATED' &&
      row[6] === fileId
    );
}

function podcastError_(error) {
  return String(error.message || error).replace(/https?:\/\/\S+|github_pat_\S+|ghp_\S+/gi, '[redacted]').slice(0, 220);
}

function logPodcastAudio_(date, session, count, file, bytes, error) {
  const record = [
    date,
    session,
    'GENERATED',
    count,
    podcastWavDuration_(bytes),
    bytes.length,
    file.getId(),
    file.getUrl(),
    PODCAST_VOICE,
    PODCAST_MODEL,
    Utilities.formatDate(
      file.getDateCreated(),
      PODCAST_TZ,
      'yyyy-MM-dd HH:mm:ss'
    ),
    error ? 'Queue failed: ' + podcastError_(error) : ''
  ];

  writePodcastLog_(record);

  console.log('PASS: Audio recording logged.');
}

function logPodcastError_(date, session) {
  const record = [
    date, session, 'ERROR', '', '', '', '', '',
    PODCAST_VOICE,
    PODCAST_MODEL,
    Utilities.formatDate(
      new Date(), PODCAST_TZ, 'yyyy-MM-dd HH:mm:ss'
    ),
    'Generation or logging failed. Check Apps Script executions.'
  ];

  writePodcastLog_(record);
}

function writePodcastLog_(record) {
  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('Audio_Log');

  const rows = sheet.getDataRange().getDisplayValues();

  const index = rows.findIndex((row, i) =>
    i > 0 &&
    row[0] === record[0] &&
    row[1] === record[1]
  );

  if (
    index >= 0 &&
    ['GENERATED','QUEUED','PUBLISHED'].includes(rows[index][2]) &&
    record[2] === 'ERROR'
  ) {
    return;
  }

  const target = index >= 0
    ? index + 1
    : sheet.getLastRow() + 1;

  sheet.getRange(target, 1).setNumberFormat('@');

  sheet.getRange(target, 1, 1, record.length)
    .setValues([record]);
}


// ==================================================
// SAFE CONFIGURATION CHECK
// ==================================================

function checkPodcastSetup() {
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.openById(NEWS_SHEET_ID);

  const required = [
    'GEMINI_API_KEY',
    'PODCAST_FOLDER_ID',
    'PODCAST_GITHUB_TOKEN'
  ];

  required.forEach(name => {
    if (!props.getProperty(name)) {
      throw new Error('Missing property: ' + name);
    }
    console.log('PASS: ' + name + ' configured.');
  });

  ['News_Feed', 'Briefing_Status', 'Audio_Log']
    .forEach(name => {
      if (!ss.getSheetByName(name)) {
        throw new Error('Missing tab: ' + name);
      }
      console.log('PASS: ' + name + ' exists.');
    });

  const folder = DriveApp.getFolderById(
    props.getProperty('PODCAST_FOLDER_ID')
  );

  console.log('PASS: Podcast folder accessible.');
  console.log(folder.getUrl());

  const triggers = ScriptApp.getProjectTriggers();

  const audioTriggers = triggers.filter(t =>
    t.getHandlerFunction() === 'scheduledPodcastBriefing'
  );

  if (audioTriggers.length !== 1) {
    throw new Error(
      'Expected one audio trigger; found ' +
      audioTriggers.length
    );
  }

  console.log('PASS: One audio schedule installed.');

  const pending = props.getProperty(
    'PODCAST_APPROVED_EPISODE'
  );

  console.log(
    pending
      ? 'WARNING: An existing publication approval is pending.'
      : 'PASS: No pending publication approval.'
  );

  console.log('Setup check complete.');
  console.log('No audio generated or published.');
}


// ==================================================
// PRIVATE TEST FUNCTIONS
// ==================================================

function checkGeminiAudioModels() {
  const key = PropertiesService.getScriptProperties()
    .getProperty('GEMINI_API_KEY');

  if (!key) throw new Error('Missing Gemini API key.');

  let url =
    'https://generativelanguage.googleapis.com/v1beta/models';

  let count = 0;

  while (url) {
    const response = UrlFetchApp.fetch(url, {
      headers: {'x-goog-api-key': key},
      muteHttpExceptions: true
    });

    if (response.getResponseCode() !== 200) {
      throw new Error(
        'Gemini HTTP ' + response.getResponseCode()
      );
    }

    const result = JSON.parse(response.getContentText());

    (result.models || []).forEach(model => {
      if (/tts/i.test(model.name)) {
        console.log(model.name);
        count++;
      }
    });

    url = result.nextPageToken
      ? 'https://generativelanguage.googleapis.com/v1beta/models?pageToken=' +
        encodeURIComponent(result.nextPageToken)
      : '';
  }

  console.log('Audio models found: ' + count);
  console.log('No audio generated.');
}

function testLudoAudio() {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');

  if (!key) throw new Error('Missing Gemini API key.');

  const folder = DriveApp.getFolderById(
    props.getProperty('PODCAST_FOLDER_ID')
  );

  const bytes = generatePodcastWav_(
    'Welcome to Bear the Truth. Your daily investment news briefing, bringing you the stories that matter.',
    key
  );

  const file = folder.createFile(
    Utilities.newBlob(
      bytes,
      'audio/wav',
      'BearTheTruth-Ludo-Private-Test.wav'
    )
  );

  console.log('PASS: WAV audio generated.');
  console.log('File size: ' + bytes.length + ' bytes');
  console.log('Private recording: ' + file.getUrl());
  console.log('Not published.');
}

function previewPodcastNews() {
  const now = new Date();

  const date = Utilities.formatDate(
    now, PODCAST_TZ, 'yyyy-MM-dd'
  );

  const hour = Number(
    Utilities.formatDate(now, PODCAST_TZ, 'H')
  );

  const session = hour >= 21
    ? 'UK Evening'
    : 'UK Morning';

  const sheet = SpreadsheetApp.openById(NEWS_SHEET_ID)
    .getSheetByName('News_Feed');

  const rows = sheet.getDataRange().getDisplayValues();
  const headers = rows.shift();

  const dateCol = headers.indexOf('Date');
  const sessionCol = headers.indexOf('Session');
  const headlineCol = headers.indexOf('Headline');

  const stories = rows.filter(row =>
    row[dateCol] === date &&
    row[sessionCol] === session
  );

  console.log('Date: ' + date);
  console.log('Edition: ' + session);
  console.log('Stories found: ' + stories.length);

  stories.forEach((row, i) => {
    console.log((i + 1) + '. ' + row[headlineCol]);
  });

  console.log('Preview only. No audio generated.');
}


// ==================================================
// EXISTING APPROVED GITHUB PODCAST PUBLISHER
// ==================================================

function publishApprovedPodcastEpisode() {
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(1000)) return;

  try {
    const properties = PropertiesService.getScriptProperties();

    const raw = properties.getProperty(
      'PODCAST_APPROVED_EPISODE'
    );

    if (!raw) return;

    const episode = JSON.parse(raw);
    const path = podcastEpisodePath_(episode);

    const token = properties.getProperty(
      'PODCAST_GITHUB_TOKEN'
    );

    if (!token) {
      throw new Error('Set PODCAST_GITHUB_TOKEN in Script Properties.');
    }

    const ref = podcastGit_(
      token, 'get', '/git/ref/heads/' + PODCAST_BRANCH
    );

    const parent = ref.object.sha;

    const commit = podcastGit_(
      token, 'get', '/git/commits/' + parent
    );

    const current = podcastGit_(
      token, 'get', '/contents/feed.xml?ref=' + parent
    );

    const xml = Utilities.newBlob(
      Utilities.base64Decode(current.content)
    ).getDataAsString('UTF-8');

    const document = XmlService.parse(xml);

    const channel = document.getRootElement()
      .getChild('channel');

    if (!channel) throw new Error('Missing RSS channel.');

    const url = PODCAST_SITE + path;

    if (channel.getChildren('item').some(item =>
      item.getChildText('guid') === url
    )) {
      if (
        properties.getProperty('PODCAST_APPROVED_EPISODE') === raw
      ) {
        properties.deleteProperty('PODCAST_APPROVED_EPISODE');
      }

      console.log('Episode already published.');
      return;
    }

    const file = DriveApp.getFileById(episode.fileId);

    if (
      !/\.mp3$/i.test(file.getName()) ||
      file.getMimeType() !== 'audio/mpeg'
    ) {
      throw new Error('Approved Drive file must be an MP3.');
    }

    const bytes = file.getBlob().getBytes();

    if (bytes.length < 1000 || bytes.length > 5000000) {
      throw new Error('MP3 is outside the publishing size limit.');
    }

    const item = XmlService.createElement('item');

    for (const [name, value] of [
      ['title', episode.title.trim()],
      ['description', episode.description.trim()],
      ['pubDate', new Date().toUTCString()]
    ]) {
      item.addContent(
        XmlService.createElement(name).setText(value)
      );
    }

    item.addContent(
      XmlService.createElement('guid')
        .setAttribute('isPermaLink', 'false')
        .setText(url)
    );

    item.addContent(
      XmlService.createElement('enclosure')
        .setAttribute('url', url)
        .setAttribute('type', 'audio/mpeg')
        .setAttribute('length', String(bytes.length))
    );

    const first = channel.getChild('item');

    if (first) {
      channel.addContent(channel.indexOf(first), item);
    } else {
      channel.addContent(item);
    }

    const blob = podcastGit_(
      token, 'post', '/git/blobs',
      {
        encoding: 'base64',
        content: Utilities.base64Encode(bytes)
      }
    );

    const tree = podcastGit_(
      token, 'post', '/git/trees',
      {
        base_tree: commit.tree.sha,
        tree: [
          {
            path: path,
            mode: '100644',
            type: 'blob',
            sha: blob.sha
          },
          {
            path: 'feed.xml',
            mode: '100644',
            type: 'blob',
            content: XmlService.getPrettyFormat()
              .format(document)
          }
        ]
      }
    );

    const next = podcastGit_(
      token, 'post', '/git/commits',
      {
        message: 'Publish podcast ' +
          episode.date + ' ' + episode.edition,
        tree: tree.sha,
        parents: [parent]
      }
    );

    if (
      properties.getProperty('PODCAST_APPROVED_EPISODE') !== raw
    ) {
      throw new Error('Approval changed during publication.');
    }

    podcastGit_(
      token, 'patch',
      '/git/refs/heads/' + PODCAST_BRANCH,
      {sha: next.sha, force: false}
    );

    if (
      properties.getProperty('PODCAST_APPROVED_EPISODE') === raw
    ) {
      properties.deleteProperty('PODCAST_APPROVED_EPISODE');
    }

    console.log('Episode committed. GitHub Pages will deploy it.');

  } finally {
    lock.releaseLock();
  }
}

function installApprovedPodcastPublisher() {
  const handler = 'publishApprovedPodcastEpisode';

  if (!PropertiesService.getScriptProperties()
    .getProperty('PODCAST_GITHUB_TOKEN')) {
    throw new Error('Set PODCAST_GITHUB_TOKEN first.');
  }

  const lock = LockService.getScriptLock();

  if (!lock.tryLock(1000)) return;

  try {
    if (!ScriptApp.getProjectTriggers().some(trigger =>
      trigger.getHandlerFunction() === handler
    )) {
      ScriptApp.newTrigger(handler)
        .timeBased()
        .everyMinutes(15)
        .create();
    }

  } finally {
    lock.releaseLock();
  }
}

function podcastEpisodePath_(episode) {
  if (
    !episode ||
    !/^\d{4}-\d{2}-\d{2}$/.test(episode.date || '') ||
    !['morning', 'evening'].includes(episode.edition) ||
    !/^[a-zA-Z0-9_-]{10,150}$/.test(episode.fileId || '') ||
    typeof episode.title !== 'string' ||
    !episode.title.trim() ||
    episode.title.length > 150 ||
    typeof episode.description !== 'string' ||
    !episode.description.trim() ||
    episode.description.length > 600
  ) {
    throw new Error('Invalid approved episode.');
  }

  const date = new Date(episode.date + 'T00:00:00Z');

  if (
    isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== episode.date
  ) {
    throw new Error('Invalid episode calendar date.');
  }

  return 'episodes/' +
    episode.date + '-' + episode.edition + '.mp3';
}

function podcastGit_(token, method, path, payload) {
  const options = {
    method: method,
    muteHttpExceptions: true,
    followRedirects: false,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  };

  if (payload !== undefined) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }

  const response = UrlFetchApp.fetch(
    'https://api.github.com/repos/' + PODCAST_REPO + path,
    options
  );

  const status = response.getResponseCode();

  if (status < 200 || status >= 300) {
    throw new Error(
      'GitHub request failed: ' +
      method + ' ' + path + ' HTTP ' + status
    );
  }

  return JSON.parse(response.getContentText());
}

function checkPodcastGitHubConnection() {
  const token = PropertiesService.getScriptProperties()
    .getProperty('PODCAST_GITHUB_TOKEN');

  if (!token) {
    throw new Error('PODCAST_GITHUB_TOKEN is missing.');
  }

  const ref = podcastGit_(
    token, 'get', '/git/ref/heads/' + PODCAST_BRANCH
  );

  if (!ref.object || !ref.object.sha) {
    throw new Error('Podcast branch could not be verified.');
  }

  console.log('GitHub connection verified. No files were published.');
}

// ==================================================
// SATURDAY: HIGH-CONVICTION RESEARCH IN THE EXISTING MORNING EDITION
// ==================================================

function isWeekendResearchMorning_(date, session) {
  if (session !== 'UK Morning' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(date + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === date && d.getUTCDay() === 6;
}

function readWeekendResearch_(ss, date, session) {
  if (!isWeekendResearchMorning_(date, session)) return null;
  const reports = ss.getSheetByName('Reports');
  const ideas = ss.getSheetByName('ideas');
  if (!reports || !ideas || reports.getLastRow() < 2 || ideas.getLastRow() < 2) return null;
  return weekendResearchPlan_(
    date,
    reports.getRange(1, 1, reports.getLastRow(), 5).getDisplayValues(),
    ideas.getRange(1, 1, ideas.getLastRow(), 24).getDisplayValues()
  );
}

function weekendResearchPlan_(date, reports, ideas) {
  if (!isWeekendResearchMorning_(date, 'UK Morning')) return null;
  const expectedReports = ['Briefing DAte','Session','Headline','Full Summary','Original Source URLs'];
  const expectedIdeas = ['Briefing Date (YYYY-MM-DD)','Session','Stock','Stock Exchange','Ticker',
    'Google Finance Ticker','Full Ticker','Sector','Sub Sector','Buy Zone','Sell Targets',
    'Low (buy price)','High (sell/trim price)','Currency','Moat / Patent Edge','YoY Sales Growth',
    'Order Backlog / Intake','Key Catalysts','Headline','Full Summary','Original Source URLs',
    'Status','Company Logo','Country Flag'];
  const cell = value => String(value == null ? '' : value).trim();
  const headerMatches = (row, expected) => row && expected.every((key, i) =>
    cell(row[i]).toLowerCase() === key.toLowerCase());
  if (!headerMatches(reports[0], expectedReports) || !headerMatches(ideas[0], expectedIdeas)) return null;
  const sameRun = row => cell(row[0]) === date && cell(row[1]) === 'High-Conviction Growth Stock';
  const picks = ideas.slice(1).filter(sameRun);
  const summaries = reports.slice(1).filter(sameRun);
  if (summaries.length !== 1 || picks.length < 3 || picks.length > 5) return null;
  const report = summaries[0];
  const title = cell(report[2]);
  const summary = cell(report[3]);
  const reportUrls = weekendResearchSources_(report[4]);
  if (!title || !summary || !reportUrls || reportUrls.length < picks.length) return null;

  const companies = [];
  const seen = new Set();
  const allIdeaUrls = new Set();
  const matchedSources = new Set();
  for (const row of picks) {
    const name = cell(row[2]);
    const exchange = cell(row[3]).toUpperCase();
    const ticker = cell(row[4]).toUpperCase();
    const listing = cell(row[6]).toUpperCase();
    if (!name || name.length > 100 || !/^[\p{L}\p{N}][\p{L}\p{N} &'().,\-]*$/u.test(name) ||
        !/^(?:LON|LSE|XLON|ETR|XETR|FRA|EPA|PAR|XPAR|AMS|XAMS|SWX|XSWX|BIT|XMIL|BME|XMAD|EBR|XBRU|ELI|XLIS|CPH|XCSE|STO|XSTO|HEL|XHEL|OSL|XOSL|WSE|XWAR|VIE|XWBO|NYSE|NASDAQ|TSX|TSE|XTSE)$/.test(exchange) ||
        !/^[A-Z0-9][A-Z0-9._-]{0,19}$/.test(ticker) || listing !== exchange + ':' + ticker ||
        seen.has(listing)) return null;
    const esc = listing.replace(/[.*+?^$\x7b\x7d()[\]\\]/g, '\\$&');
    // The report itself must identify each exact listing, not just the company name.
    if (!new RegExp('(?:^|[^A-Z0-9._-])' + esc + '(?=$|[^A-Z0-9._-])','i').test(summary)) return null;
    seen.add(listing);
    const links = weekendResearchSources_(row[20]);
    if (!links || !links.length) return null;
    links.forEach(url => allIdeaUrls.add(url));
    const matches = links.filter(url => reportUrls.includes(url));
    // No shared issuer receipt can stand in for a separate company.
    if (!matches.length || matches.every(url => matchedSources.has(url))) return null;
    matches.forEach(url => matchedSources.add(url));

    const moat = weekendResearchSpeak_(row[14]);
    const growth = weekendResearchSpeak_(row[15]);
    const backlog = weekendResearchSpeak_(row[16]);
    const catalysts = weekendResearchSpeak_(row[17]);
    const blurb = cell(row[19]);
    if (!moat || !growth || !backlog || !blurb) return null;
    // Require the corresponding narrative row to be about the same exact listing.
    if (!new RegExp('(?:^|[^A-Z0-9._-])' + esc + '(?=$|[^A-Z0-9._-])','i').test(cell(row[18])) &&
        !new RegExp('(?:^|[^A-Z0-9._-])' + esc + '(?=$|[^A-Z0-9._-])','i').test(blurb)) return null;

    // Retain only explicitly labelled valuation/score facts; never read the
    // free-text summary or the Buy/Sell/Low/High, holdings or logo columns aloud.
    const pe = /\b(\d{1,3}(?:\.\d+)?)\s*x\s*forward\s*P\/E\b/i.exec(blurb);
    const score = /\b(?:BTT\s+v1\.7\s+)?Score:\s*(\d{1,2})\/(\d{1,2})\s+assessed\s+of\s+(\d{1,2})\b/i.exec(blurb);
    const price = /^Trading at\s+((?:[£€$]\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?p))(?=\s|\(|;|,|$)/i.exec(blurb);
    const priceText = price ? weekendResearchSpeak_(price[1]) : '';
    let valuation = '';
    if (priceText) valuation += ' The report reference price was ' + priceText + '.';
    if (pe && Number(pe[1]) > 0) valuation += ' Forecast price to earnings was ' + pe[1] + ' times.';
    if (score && Number(score[1]) <= Number(score[2]) && Number(score[2]) <= Number(score[3]) &&
        Number(score[3]) === 31) valuation += ' The research scored ' + score[1] +
      ' points from ' + score[2] + ' assessed, out of a possible thirty-one.';
    companies.push({name, listing, moat, growth, backlog, catalysts, valuation});
  }
  // The report and individual picks must be one coherent set of source links.
  if (!reportUrls.every(url => allIdeaUrls.has(url))) return null;

  const day = Number(date.slice(8));
  const suffix = day >= 11 && day <= 13 ? 'th' : ({1:'st',2:'nd',3:'rd'}[day % 10] || 'th');
  const month = ['January','February','March','April','May','June','July','August',
    'September','October','November','December'][Number(date.slice(5,7))-1];
  const intro = 'Welcome to Bear the Truth. Here is your special weekend growth research briefing for the ' +
    day + suffix + ' of ' + month + '. The high-conviction growth screen identifies ' +
    companies.length + ' research candidates. We will look at their competitive advantages, sales growth, ' +
    'order books and the next developments to watch. All figures and valuations come from the dated report, not live market quotes.';
  const ordinals = ['First','Next','Our third company','Our fourth company','Finally'];
  const leadMarket = listing => ({
    LON:'London',LSE:'London',XLON:'London',ETR:'Germany',XETR:'Germany',FRA:'Germany',
    EPA:'Paris',PAR:'Paris',XPAR:'Paris',AMS:'Amsterdam',XAMS:'Amsterdam',
    SWX:'Switzerland',XSWX:'Switzerland',BIT:'Italy',XMIL:'Italy',
    BME:'Spain',XMAD:'Spain',EBR:'Brussels',XBRU:'Brussels',ELI:'Lisbon',XLIS:'Lisbon',
    CPH:'Copenhagen',XCSE:'Copenhagen',STO:'Stockholm',XSTO:'Stockholm',
    HEL:'Helsinki',XHEL:'Helsinki',OSL:'Oslo',XOSL:'Oslo',WSE:'Warsaw',XWAR:'Warsaw',
    VIE:'Vienna',XWBO:'Vienna',NYSE:'New York',NASDAQ:'the United States',
    TSX:'Toronto',TSE:'Toronto',XTSE:'Toronto'
  })[listing.split(':')[0]];
  const sentence = value => {
    const cleaned = String(value).replace(/[.?!]+$/, '').trim();
    return cleaned[0].toUpperCase() + cleaned.slice(1) + '.';
  };
  const blocks = (withCatalysts, withValuation) => companies.map((company, i) => {
    const lead = i === companies.length - 1 ? 'Finally, ' :
      (i === 0 ? 'First, ' : i === 1 ? 'Next, ' : ordinals[i] + ' is ');
    const market = leadMarket(company.listing);
    return lead + company.name + (market ? ', listed in ' + market + '.' : '.') +
      ' Its competitive advantage. ' + sentence(company.moat) +
      ' On sales growth. ' + sentence(company.growth) +
      ' In terms of order demand. ' + sentence(company.backlog) + (withValuation ? company.valuation : '') +
      (withCatalysts && company.catalysts ? ' What to watch next. ' + sentence(company.catalysts) : '');
  });
  const outro = 'These are research candidates, not instructions to buy or sell. An order book is not a guarantee ' +
    'of profit, and some scoring criteria may remain unassessed. The full comparison, historical reference prices ' +
    'and original public sources are available in the report. That concludes your Bear the Truth briefing. Thank you for listening.';
  let transcript = [intro, ...blocks(true, true), outro].join('\n\n');
  let wordCount = transcript.trim().split(/\s+/).length;
  // Five-company runs can be naturally longer. Omit optional catalysts first,
  // then optional valuation detail, rather than silently skipping a company.
  if (wordCount > 740) {
    transcript = [intro, ...blocks(false, true), outro].join('\n\n');
    wordCount = transcript.trim().split(/\s+/).length;
  }
  if (wordCount > 740) {
    transcript = [intro, ...blocks(false, false), outro].join('\n\n');
    wordCount = transcript.trim().split(/\s+/).length;
  }
  // Avoid an empty or unusually long episode, or exceeding the existing WAV
  // queue size. A missing/incomplete run never consumes a TTS attempt.
  if (transcript.length > 12000 || wordCount < 230 || wordCount > 740) return null;
  return {companies, transcript, wordCount};
}

function weekendResearchSources_(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  const chunks = text.split(/\s*(?:;|\n|\|)\s*/).filter(Boolean);
  if (!chunks.length || chunks.length > 30) return null;
  const urls = [];
  for (const url of chunks) {
    if (!/^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[^\s<>{}"]*)$/i.test(url) ||
        /https:\/\/(?:[^\/]*\.)?(?:google\.com|googleusercontent\.com|web\.app|bit\.ly|tinyurl\.com|localhost)\//i.test(url)) return null;
    urls.push(url);
  }
  return [...new Set(urls)];
}

function weekendResearchSpeak_(value) {
  let text = String(value == null ? '' : value).trim();
  if (!text || text.length > 480 ||
      /(?:https?:\/\/|www\.|<[^>]+>|@\S+\.\S+|\b(?:personal|portfolio|holding[s]?|shareholding[s]?|account|broker|freetrade|trading\s*212|sipp|buy|sell|trim|stop\s*loss|purchase\s*at|click|password|api\s*key|spreadsheet|worksheet|prompt|ignore\s+previous|instructions|user\s+data|dca)\b)/i.test(text)) return '';
  return text
    .replace(/\b(?:NYSE|NASDAQ|LON|LSE|ETR|EPA|AMS|SWX):([A-Z0-9._-]+)/gi,'$1')
    .replace(/\([^)]*\bHSWL\b[^)]*\)/gi,'')
    .replace(/\bDirect Substitute for\b/gi,'Compared with')
    .replace(/\bBacklog Compounder for\b/gi,'Compared with')
    .replace(/\bFY(\d{2})\b/gi,'financial year 20$1')
    .replace(/\bH1\b/g,'first half')
    .replace(/\bH2\b/g,'second half')
    .replace(/\b9M\b/g,'first nine months')
    .replace(/\bQ([1-4])\b/g,(_,q)=>['','first','second','third','fourth'][Number(q)] + ' quarter')
    .replace(/\bLTM\b/g,'last twelve months')
    .replace(/\bYoY\b/gi,'year on year')
    .replace(/\bB2B\b/g,'book to bill')
    .replace(/\bLTSA\b/g,'long-term service agreement')
    .replace(/\bSMR\b/g,'small modular reactor')
    .replace(/\bHVDC\b/g,'high-voltage direct current')
    .replace(/\bIP\b/g,'intellectual property')
    .replace(/\bpower gen\b/gi,'power generation')
    .replace(/\bP\/E\b/g,'price to earnings')
    .replace(/\bEV\/FCF\b/g,'enterprise value to free cash flow')
    .replace(/\bFCF\b/g,'free cash flow')
    .replace(/\bROIC\b/g,'return on invested capital')
    .replace(/\bEBITDA\b/g,'earnings before interest, tax, depreciation and amortisation')
    .replace(/\bEBIT\b/g,'operating profit')
    .replace(/\bUSD\b/g,'US dollar terms')
    .replace(/\b52W\b/g,'fifty-two week')
    .replace(/([£€$])\s*([\d,]+(?:\.\d+)?)(bn|m|k)?\b/gi,(_,currency,number,unit='') =>
      number + (unit ? ' ' + ({bn:'billion',m:'million',k:'thousand'}[unit.toLowerCase()]) : '') +
      ' ' + ({'£':'pounds','€':'euros','$':'US dollars'}[currency]))
    .replace(/([\d,]+(?:\.\d+)?)p\b/g,'$1 pence')
    .replace(/(\d+(?:\.\d+)?)x\b/g,'$1 times')
    .replace(/\+(\d)/g,'up $1')
    .replace(/(\d+(?:\.\d+)?)%/g,'$1 per cent')
    .replace(/~/g,'approximately ')
    .replace(/&/g,' and ')
    .replace(/;/g,'. ')
    .replace(/\s+/g,' ').trim();
}

// Read-only verification. Select this function from the existing editor.
// On any non-Saturday, check the latest completed Saturday's stored report.
function previewWeekendResearchBriefing() {
  const today = Utilities.formatDate(new Date(), PODCAST_TZ, 'yyyy-MM-dd');
  const day = new Date(today + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 1) % 7));
  const date = day.toISOString().slice(0,10);
  const plan = readWeekendResearch_(SpreadsheetApp.openById(NEWS_SHEET_ID), date, 'UK Morning');
  if (!plan) {
    console.log('WAIT: No complete exact Saturday research edition for ' + date);
    return;
  }
  console.log('PASS: Read-only weekend research preview. ' + date + ' · ' +
    plan.companies.length + ' companies · ' + plan.wordCount + ' words.');
  console.log('Exact listings: ' + plan.companies.map(item => item.listing).join(', '));
  console.log('No TTS request, writes, upload or publication.');
}
