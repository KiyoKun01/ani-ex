import WebTorrent from 'webtorrent';

let client = null;
let currentTorrent = null;
let currentServer = null;

export function initClient() {
  if (!client) {
    client = new WebTorrent();
    client.on('error', (err) => {
      console.error('WebTorrent client error:', err.message);
    });
  }
}

export function closeTorrent(torrent = currentTorrent) {
  if (torrent !== currentTorrent) return;

  if (currentServer) {
    currentServer.close();
    currentServer = null;
  }
  if (currentTorrent) {
    try {
      currentTorrent.destroy();
    } catch(e) {}
    currentTorrent = null;
  }
}

export function shutdown() {
  closeTorrent();
  if (client) {
    client.destroy();
    client = null;
  }
}

export function streamTorrent(magnetUrl) {
  return new Promise((resolve, reject) => {
    initClient();
    closeTorrent(); // only one stream at a time

    // Timeout if it takes too long to fetch metadata
    const timeout = setTimeout(() => {
        closeTorrent();
        reject(new Error("Timeout fetching torrent metadata"));
    }, 20000);

    currentTorrent = client.add(magnetUrl, (torrent) => {
      clearTimeout(timeout);
      
      // Select the largest video file
        if (torrent.files.length === 0) {
          closeTorrent(torrent);
          reject(new Error("No files found in torrent"));
          return;
        }
      const file = torrent.files.reduce((a, b) => a.length > b.length ? a : b);

      currentServer = torrent.createServer();
      currentServer.listen(0, () => {
        const port = currentServer.address().port;
        const streamUrl = `http://localhost:${port}/${torrent.files.indexOf(file)}`;
        
        // Wait for the stream to actually be somewhat ready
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
