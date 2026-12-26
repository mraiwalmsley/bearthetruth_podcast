// Install in an owner-only Google Apps Script project. Set secrets in Script Properties.
const PODCAST_REPO = 'mraiwalmsley/bearthetruth_podcast';
const PODCAST_BRANCH = 'main';
const PODCAST_SITE = 'https://mraiwalmsley.github.io/bearthetruth_podcast/';
const ITUNES_NS = 'http://www.itunes.com/dtds/podcast-1.0.dtd';

function publishApprovedPodcastEpisode() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const properties = PropertiesService.getScriptProperties();
    const raw = properties.getProperty('PODCAST_APPROVED_EPISODE');
    if (!raw) return;
    const episode = JSON.parse(raw);
    const path = podcastEpisodePath_(episode);
    const token = properties.getProperty('PODCAST_GITHUB_TOKEN');
    if (!token) throw new Error('Set PODCAST_GITHUB_TOKEN in Script Properties.');

    const ref = podcastGit_(token, 'get', '/git/ref/heads/' + PODCAST_BRANCH);
    const parent = ref.object.sha;
    const commit = podcastGit_(token, 'get', '/git/commits/' + parent);
    const current = podcastGit_(token, 'get', '/contents/feed.xml?ref=' + parent);
    const xml = Utilities.newBlob(Utilities.base64Decode(current.content)).getDataAsString('UTF-8');
    const document = XmlService.parse(xml);
    const channel = document.getRootElement().getChild('channel');
    if (!channel) throw new Error('Missing RSS channel.');
    const url = PODCAST_SITE + path;
    if (channel.getChildren('item').some(item => item.getChildText('guid') === url)) {
      if (properties.getProperty('PODCAST_APPROVED_EPISODE') === raw) {
        properties.deleteProperty('PODCAST_APPROVED_EPISODE');
      }
      console.log('Episode already published.');
      return;
    }

    const file = DriveApp.getFileById(episode.fileId);
    if (!/\.mp3$/i.test(file.getName()) || file.getMimeType() !== 'audio/mpeg') {
      throw new Error('Approved Drive file must be an MP3.');
    }
    const bytes = file.getBlob().getBytes();
    if (bytes.length < 1000 || bytes.length > 5000000) {
      throw new Error('MP3 is outside the 1 KB to 5 MB publishing limit.');
    }

    const item = XmlService.createElement('item');
    for (const [name, value] of [
      ['title', episode.title.trim()],
      ['description', episode.description.trim()],
      ['pubDate', new Date().toUTCString()],
    ]) {
      item.addContent(XmlService.createElement(name).setText(value));
    }
    item.addContent(XmlService.createElement('guid').setAttribute('isPermaLink', 'false').setText(url));
    item.addContent(XmlService.createElement('enclosure')
      .setAttribute('url', url)
      .setAttribute('type', 'audio/mpeg')
      .setAttribute('length', String(bytes.length)));

    // Optional duration for Spotify / podcast apps
    if (Number.isFinite(episode.seconds) && episode.seconds > 0 && episode.seconds < 3600) {
      const dur = XmlService.createElement('duration', ITUNES_NS);
      dur.setText(String(Math.round(episode.seconds)));
      item.addContent(dur);
    }

    const first = channel.getChild('item');
    if (first) channel.addContent(channel.indexOf(first), item);
    else channel.addContent(item);

    const blob = podcastGit_(token, 'post', '/git/blobs', {
      encoding: 'base64', content: Utilities.base64Encode(bytes),
    });
    const tree = podcastGit_(token, 'post', '/git/trees', {
      base_tree: commit.tree.sha,
      tree: [
        {path, mode: '100644', type: 'blob', sha: blob.sha},
        {path: 'feed.xml', mode: '100644', type: 'blob',
          content: XmlService.getPrettyFormat().format(document)},
      ],
    });
    const next = podcastGit_(token, 'post', '/git/commits', {
      message: 'Publish podcast ' + episode.date + ' ' + episode.edition,
      tree: tree.sha, parents: [parent],
    });
    if (properties.getProperty('PODCAST_APPROVED_EPISODE') !== raw) {
      throw new Error('Approval changed during publication.');
    }
    podcastGit_(token, 'patch', '/git/refs/heads/' + PODCAST_BRANCH, {sha: next.sha, force: false});
    if (properties.getProperty('PODCAST_APPROVED_EPISODE') === raw) {
      properties.deleteProperty('PODCAST_APPROVED_EPISODE');
    }
    console.log('Episode committed. GitHub Pages will deploy it.');
  } finally {
    lock.releaseLock();
  }
}

function installApprovedPodcastPublisher() {
  const handler = 'publishApprovedPodcastEpisode';
  if (!PropertiesService.getScriptProperties().getProperty('PODCAST_GITHUB_TOKEN')) {
    throw new Error('Set PODCAST_GITHUB_TOKEN in Script Properties first.');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === handler)) {
      ScriptApp.newTrigger(handler).timeBased().everyMinutes(15).create();
    }
  } finally {
    lock.releaseLock();
  }
}

function podcastEpisodePath_(episode) {
  if (!episode || !/^\d{4}-\d{2}-\d{2}$/.test(episode.date || '') ||
      !['morning', 'evening'].includes(episode.edition) ||
      !/^[a-zA-Z0-9_-]{10,150}$/.test(episode.fileId || '') ||
      typeof episode.title !== 'string' || !episode.title.trim() || episode.title.length > 150 ||
      typeof episode.description !== 'string' || !episode.description.trim() || episode.description.length > 600) {
    throw new Error('Invalid approved episode. Check date, edition, fileId, title and description.');
  }
  const date = new Date(episode.date + 'T00:00:00Z');
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== episode.date) {
    throw new Error('Invalid episode calendar date.');
  }
  return 'episodes/' + episode.date + '-' + episode.edition + '.mp3';
}

function podcastGit_(token, method, path, payload) {
  const options = {
    method,
    muteHttpExceptions: true,
    followRedirects: false,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  };
  if (payload !== undefined) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  const response = UrlFetchApp.fetch('https://api.github.com/repos/' + PODCAST_REPO + path, options);
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) throw new Error('GitHub request failed: ' + method + ' ' + path + ' HTTP ' + status);
  return JSON.parse(response.getContentText());
}
