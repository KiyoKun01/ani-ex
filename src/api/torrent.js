import WebTorrent from 'webtorrent';

let client = null;
let currentTorrent = null;
let currentServer = null;

const TRACKERS = [
  'http://nyaa.tracker.wf:7777/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
];

function ensureTrackers(magnetUrl) {
  let url = magnetUrl;
  for (const tr of TRACKERS) {
    if (!url.includes(encodeURIComponent(tr)) && !url.includes(tr)) {
      url += `&tr=${encodeURIComponent(tr)}`;
    }
  }
  return url;
}

export function initClient() {
  if (!client) {
    client = new WebTorrent();
    client.on('error', (err) => {
      console.error('WebTorrent client error:', err.message);
    });
  }
}

export function closeTorrent(torrent = currentTorrent) {
  if (torrent && currentTorrent && torrent !== currentTorrent) return;

  if (currentServer) {
    try {
      currentServer.close();
    } catch (e) {}
    currentServer = null;
  }
  if (currentTorrent) {
    try {
      currentTorrent.destroy();
    } catch (e) {}
    currentTorrent = null;
  }
}

export function shutdown() {
  closeTorrent();
  if (client) {
    try {
      client.destroy();
    } catch (e) {}
    client = null;
  }
}

function findEpisodeFile(files, epNum) {
  if (!epNum || files.length <= 1) {
    return files.reduce((a, b) => a.length > b.length ? a : b);
  }
  const num = parseInt(epNum, 10);
  if (isNaN(num)) {
    return files.reduce((a, b) => a.length > b.length ? a : b);
  }
  const p2 = String(num);
  
  const regexes = [
    new RegExp(`(?<![a-zA-Z])(?:episode|ep|e)[\\s._-]*0*${p2}(?:[^0-9]|$)`, 'i'),
    new RegExp(`[\\[\\s_-]0*${p2}[\\]\\s_.-]`, 'i'),
  ];

  for (const re of regexes) {
    const match = files.find(f => re.test(f.name));
    if (match) return match;
  }
  return files.reduce((a, b) => a.length > b.length ? a : b);
}

export function streamTorrent(magnetUrl, episodeNumber = null) {
  return new Promise((resolve, reject) => {
    initClient();
    closeTorrent(); // only one stream at a time

    const enrichedMagnet = ensureTrackers(magnetUrl);

    // Timeout if it takes too long to fetch metadata
    const timeout = setTimeout(() => {
      closeTorrent();
      reject(new Error("Timeout fetching torrent metadata (no peers found)"));
    }, 25000);

    currentTorrent = client.add(enrichedMagnet, (torrent) => {
      clearTimeout(timeout);

      if (!torrent.files || torrent.files.length === 0) {
        closeTorrent(torrent);
        reject(new Error("No files found in torrent"));
        return;
      }

      // Prioritize video files and match the requested episode
      const videoFiles = torrent.files.filter(f => /\.(mp4|mkv|avi|webm|mov|flv)$/i.test(f.name));
      const pool = videoFiles.length > 0 ? videoFiles : torrent.files;
      const file = findEpisodeFile(pool, episodeNumber);

      // In WebTorrent v3, createServer is on the client instance
      currentServer = client.createServer();
      currentServer.listen(0, () => {
        const port = currentServer.address().port;
        const relativePath = file.path.replace(/\\/g, '/');
        const encodedPath = relativePath.split('/').map(segment => encodeURIComponent(segment)).join('/');
        const streamUrl = `http://127.0.0.1:${port}/webtorrent/${torrent.infoHash}/${encodedPath}`;

        resolve({
          url: streamUrl,
          file: file,
          torrent: torrent
        });
      });
    });

    currentTorrent.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}
