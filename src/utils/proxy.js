import http from 'http';
import https from 'https';

let server = null;
let currentPort = null;

/**
 * Start the local proxy server to decode PNG-steganography video streams
 * and rewrite m3u8 playlists.
 */
export async function startProxy() {
  if (server) return currentPort;

  return new Promise((resolve, reject) => {
    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url, `http://localhost:${currentPort}`);
        const targetUrl = reqUrl.searchParams.get('url');
        
        if (!targetUrl) {
          res.statusCode = 400;
          return res.end('Missing url');
        }

        const headers = {
          'Referer': 'https://animetsu.net/',
          'Origin': 'https://animetsu.net',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        };

        const targetUrlObj = new URL(targetUrl);
        const requestModule = targetUrlObj.protocol === 'https:' ? https : http;

        const proxyReq = requestModule.get(targetUrl, { headers }, (proxyRes) => {
          // Follow redirects
          if ([301, 302, 307, 308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
            const redirectUrl = new URL(proxyRes.headers.location, targetUrl).href;
            res.writeHead(302, { 'Location': `/?url=${encodeURIComponent(redirectUrl)}` });
            return res.end();
          }

          const contentType = proxyRes.headers['content-type'] || '';

          // Handle PNG steganography segments
          if (contentType.includes('image/png') || contentType.includes('image/')) {
            res.writeHead(200, { 'Content-Type': 'video/MP2T' });
            let buffer = Buffer.alloc(0);
            let foundStart = false;
            
            proxyRes.on('data', chunk => {
              if (!foundStart) {
                buffer = Buffer.concat([buffer, chunk]);
                // IEND chunk signature in PNG
                const iend = buffer.indexOf(Buffer.from('49454E44ae426082', 'hex'));
                if (iend !== -1 && buffer.length > iend + 8) {
                  foundStart = true;
                  res.write(buffer.slice(iend + 8)); // Strip PNG data, write raw MPEG-TS
                }
              } else {
                res.write(chunk);
              }
            });
            proxyRes.on('end', () => res.end());
            proxyRes.on('error', () => res.end());
          } 
          // Handle M3U8 playlists
          else {
            res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
            let body = '';
            proxyRes.on('data', c => body += c);
            proxyRes.on('end', () => {
              // Rewrite all URIs in the M3U8 to route through our proxy
              const lines = body.split('\n').map(line => {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                  const absoluteUrl = new URL(trimmed, targetUrl).href;
                  return `http://127.0.0.1:${currentPort}/?url=${encodeURIComponent(absoluteUrl)}`;
                }
                return line;
              });
              res.end(lines.join('\n'));
            });
            proxyRes.on('error', () => res.end());
          }
        });

        proxyReq.on('error', (err) => {
          res.statusCode = 500;
          res.end(err.message);
        });

      } catch (err) {
        res.statusCode = 500;
        res.end(err.message);
      }
    });

    server.listen(0, '127.0.0.1', () => {
      currentPort = server.address().port;
      resolve(currentPort);
    });

    server.on('error', (err) => {
      server = null;
      reject(err);
    });
  });
}

export function getProxyUrl(targetUrl) {
  if (!server || !currentPort) {
    throw new Error('Proxy server is not running');
  }
  const encodedUrl = encodeURIComponent(targetUrl);
  // Add a dummy .m3u8 path so video players correctly auto-detect HLS format
  return `http://127.0.0.1:${currentPort}/stream.m3u8?url=${encodedUrl}`;
}
