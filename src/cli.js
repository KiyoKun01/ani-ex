// ─── Headless CLI Mode ───────────────────────────────────────────
// Supports non-interactive terminal & server workflows:
//   ani-ex search <query> [--json]
//   ani-ex info <id|query> [--json]
//   ani-ex dl <id|query> --ep 1|1-5|all [--type sub|dub|hindi] [--source auto|megaplay|anikoto|animeheaven] [--quality best|1080p|720p] [--out <dir>]
//   ani-ex watch <id|query> [--ep 1] [--type sub|dub|hindi] [--player mpv|vlc|iina]
//   ani-ex history [--clear] [--json]
//   ani-ex config [--api-url <url>] [--download-dir <dir>] [--player <name>] [--images <sixel|off>] [--theme <tokyo|mono|velvet>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  search,
  getEpisodeList,
  getPlayableStreams,
  resolveStreamSource,
  resolveFirstPlayableStream,
} from './api/provider.js';
import { downloadEpisode } from './utils/downloader.js';
import { launchPlayer } from './utils/player.js';
import { stopProxy } from './utils/proxy.js';
import { getContinueWatching, clearWatchHistory, recordWatchProgress } from './utils/history.js';
import { loadConfig, saveConfig, getDefaultDownloadDir } from './utils/config.js';

function getVersion() {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../package.json');
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '2.0.0';
  } catch {
    return '2.0.0';
  }
}

export function printHelp() {
  console.log(`
ANI-EX v${getVersion()} — Anime Streaming & Downloading in Your Terminal

USAGE:
  ani-ex                                 Launch interactive TUI
  ani-ex [tui-flags]                     Launch TUI (--no-images, --no-anim, --api <url>)
  ani-ex <command> [options]             Run headless CLI command

COMMANDS:
  search <query>                         Search anime catalog [--json]
  info <id|query>                        Show anime metadata & episodes [--json]
  dl <id|query>                          Download episode(s) headlessly
    --ep <1 | 1-5 | 1,3,5 | all>           Episode selection (default: 1)
    --type <sub|dub|hindi>                 Audio/subtitle track (default: sub)
    --source <auto|megaplay|anikoto|animeheaven|desidub>
    --quality <best|1080p|720p|480p>       Preferred HLS resolution (default: best)
    --out <dir>                            Output directory
  watch <id|query>                       Launch episode stream directly in player
    --ep <num>                             Episode number (default: 1)
    --type <sub|dub|hindi>                 Audio/subtitle track (default: sub)
    --player <mpv|vlc|iina|mpv-android>    External video player
  history                                Show Continue Watching history [--clear] [--json]
  config                                 View or update ~/.aniex/config.json
    --api-url <url>                        Optional remote Anivault-API base URL ("" resets to built-in)
    --download-dir <dir>                   Default download folder
    --player <name>                        Default player
    --images <sixel|off>                   Poster art mode (default: sixel HD; off = Text Only)
    --theme <tokyo|mono|velvet>            TUI color palette (default: tokyo)

OPTIONS:
  -h, --help                             Show help message
  -v, --version                          Show version
`);
}

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const [k, inlineVal] = a.slice(2).split('=');
      if (inlineVal !== undefined) {
        flags[k] = inlineVal;
      } else if (i + 1 < args.length && !args[i + 1].startsWith('-')) {
        flags[k] = args[++i];
      } else {
        flags[k] = true;
      }
    } else if (a === '-h' || a === '-v') {
      flags[a.slice(1)] = true;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

export function parseEpisodeSpec(spec, maxEpisodes = null) {
  if (!spec || spec === true) return [1];
  const raw = String(spec).trim().toLowerCase();
  if (raw === 'all') {
    const count = maxEpisodes || 1;
    return Array.from({ length: count }, (_, i) => i + 1);
  }

  const nums = new Set();
  for (const part of raw.split(',')) {
    const p = part.trim();
    const range = p.match(/^(\d+)-(\d+)$/);
    if (range) {
      let start = parseInt(range[1], 10);
      let end = parseInt(range[2], 10);
      if (start > end) [start, end] = [end, start];
      if (maxEpisodes) end = Math.min(end, maxEpisodes);
      for (let n = start; n <= end; n++) if (n > 0) nums.add(n);
    } else if (/^\d+$/.test(p)) {
      const n = parseInt(p, 10);
      if (n > 0) nums.add(n);
    }
  }
  return Array.from(nums).sort((a, b) => a - b);
}

async function resolveAnimeTarget(target) {
  if (!target) throw new Error('Missing anime ID or search query');
  if (/^\d+$/.test(target) || /^mal-\d+$/i.test(target)) {
    const data = await getEpisodeList(target);
    if (!data?.meta) throw new Error(`Anime ID "${target}" not found`);
    return { showId: target, ...data };
  }
  const results = await search(target);
  if (!results || results.length === 0) throw new Error(`No anime found matching "${target}"`);
  const first = results[0];
  const data = await getEpisodeList(first.id);
  return { showId: first.id, ...(data || { meta: first, episodes: [] }) };
}

function pickPreferredStreams(streams, sourcePref = 'auto') {
  if (!sourcePref || sourcePref === 'auto') return streams;
  const pref = sourcePref.toLowerCase();
  const matched = streams.filter((s) => s.provider === pref || (s.providerName || '').toLowerCase().includes(pref));
  return matched.length > 0 ? matched : streams;
}

export async function runCli(argv) {
  const { positional, flags } = parseFlags(argv);
  const cmd = positional[0];

  if (flags.help || flags.h || cmd === 'help') {
    printHelp();
    return 0;
  }
  if (flags.version || flags.v) {
    console.log(`ani-ex v${getVersion()}`);
    return 0;
  }

  try {
    if (cmd === 'search') {
      const query = positional.slice(1).join(' ');
      if (!query) throw new Error('Usage: ani-ex search <query>');
      const results = await search(query);
      if (flags.json) {
        console.log(JSON.stringify(results, null, 2));
      } else if (results.length === 0) {
        console.log(`No results found for "${query}".`);
      } else {
        console.log(`\nSearch results for "${query}":\n`);
        results.forEach((a, i) => {
          console.log(`  ${String(i + 1).padStart(2, '0')}. [${a.id}] ${a.name} (${a.type || 'TV'}, ${a.subEpisodes || '?'} eps, ${a.score || '?'}%)`);
        });
      }
      return 0;
    }

    if (cmd === 'info') {
      const target = positional.slice(1).join(' ');
      const { showId, meta, episodes } = await resolveAnimeTarget(target);
      if (flags.json) {
        console.log(JSON.stringify({ showId, meta, episodeCount: episodes.length }, null, 2));
      } else {
        console.log(`\n${meta.name} (ID: ${showId}${meta.malId ? `, MAL: ${meta.malId}` : ''})`);
        console.log(`Type: ${meta.type} | Status: ${meta.status} | Score: ${meta.score || '?'}% | Episodes: ${episodes.length}`);
        if (meta.genres?.length) console.log(`Genres: ${meta.genres.join(', ')}`);
        if (meta.description) console.log(`\n${meta.description.slice(0, 400)}`);
      }
      return 0;
    }

    if (cmd === 'history') {
      if (flags.clear) {
        clearWatchHistory();
        console.log('Watch history cleared.');
        return 0;
      }
      const list = getContinueWatching(20);
      if (flags.json) {
        console.log(JSON.stringify(list, null, 2));
      } else if (list.length === 0) {
        console.log('No watch history yet.');
      } else {
        console.log('\nContinue Watching:\n');
        list.forEach((item, i) => {
          console.log(
            `  ${String(i + 1).padStart(2, '0')}. [${item.showId}] ${item.animeName} — Last EP ${item.lastEpisode}, Next EP ${item.nextEpisode} [${(item.mode || 'sub').toUpperCase()}]`
          );
        });
      }
      return 0;
    }

    if (cmd === 'config') {
      if (flags['api-url'] !== undefined) saveConfig('apiUrl', flags['api-url'] === true ? '' : String(flags['api-url']));
      if (flags['download-dir'] !== undefined) saveConfig('downloadDir', String(flags['download-dir']));
      if (flags.player !== undefined) saveConfig('player', String(flags.player));
      if (flags.images !== undefined) {
        const imgVal = String(flags.images).toLowerCase() === 'off' ? 'off' : 'sixel';
        saveConfig('imageProtocol', imgVal);
      }
      if (flags.theme !== undefined) {
        const t = String(flags.theme).toLowerCase();
        saveConfig('theme', ['tokyo', 'mono', 'velvet'].includes(t) ? t : 'tokyo');
      }
      const cfg = loadConfig();
      console.log(JSON.stringify({ ...cfg, effectiveDownloadDir: cfg.downloadDir || getDefaultDownloadDir() }, null, 2));
      return 0;
    }

    if (cmd === 'dl' || cmd === 'download') {
      const target = positional.slice(1).join(' ');
      const { showId, meta, episodes } = await resolveAnimeTarget(target);
      const mode = String(flags.type || 'sub').toLowerCase();
      const sourcePref = String(flags.source || 'auto').toLowerCase();
      const quality = String(flags.quality || 'best');
      const outputDir = flags.out ? path.resolve(String(flags.out)) : null;
      const epNumbers = parseEpisodeSpec(flags.ep || '1', episodes.length || null);

      console.log(`Downloading ${meta.name} [${mode.toUpperCase()}] — Episodes: ${epNumbers.join(', ')}`);

      for (const epNum of epNumbers) {
        process.stdout.write(`\n[EP ${epNum}] Fetching stream sources... `);
        const streams = await getPlayableStreams(
          showId,
          String(epNum),
          mode,
          null,
          { malId: meta.malId, includeDesidub: mode === 'hindi' || sourcePref === 'desidub' },
          meta.name
        );

        const candidates = pickPreferredStreams(streams, sourcePref);
        if (candidates.length === 0) {
          console.log('FAILED (no streams found)');
          continue;
        }

        try {
          const resolved =
            sourcePref !== 'auto'
              ? await resolveFirstPlayableStream([...candidates, ...streams.filter((s) => !candidates.includes(s))])
              : await resolveFirstPlayableStream(candidates);

          console.log(`using ${resolved.providerName}`);
          const { filePath, subtitlePath } = await downloadEpisode(
            resolved,
            { animeName: meta.name, episodeNumber: epNum, mode, outputDir, quality },
            (prog) => {
              const pct = prog.percent !== null && prog.percent !== undefined ? `${prog.percent}%` : '...';
              process.stdout.write(`\r  Progress: ${pct} (${prog.stage})   `);
            }
          );
          console.log(`\n  Saved: ${filePath}${subtitlePath ? ` (+ ${path.basename(subtitlePath)})` : ''}`);
        } catch (err) {
          console.log(`\n  [EP ${epNum}] Error: ${err.message}`);
        }
      }
      return 0;
    }

    if (cmd === 'watch') {
      const target = positional.slice(1).join(' ');
      const { showId, meta, episodes } = await resolveAnimeTarget(target);
      const epNum = parseInt(String(flags.ep || '1'), 10) || 1;
      const mode = String(flags.type || 'sub').toLowerCase();

      console.log(`Resolving ${meta.name} EP ${epNum} [${mode.toUpperCase()}]...`);
      const streams = await getPlayableStreams(
        showId,
        String(epNum),
        mode,
        null,
        { malId: meta.malId, includeDesidub: mode === 'hindi' },
        meta.name
      );
      if (streams.length === 0) throw new Error('No playable streams found');

      const resolved = await resolveFirstPlayableStream(streams);
      console.log(`Streaming via ${resolved.providerName}...`);

      await launchPlayer(resolved.url, `${meta.name} - EP ${epNum}`, {
        referer: resolved.referer,
        subtitles: resolved.subtitles,
        hlsProxyUrl: resolved.hlsProxyUrl,
        mp4ProxyUrl: resolved.mp4ProxyUrl,
        type: resolved.type,
        preferredPlayer: flags.player ? String(flags.player) : undefined,
      });

      recordWatchProgress({
        showId,
        malId: meta.malId,
        animeName: meta.name,
        imageUrl: meta.thumbnail,
        episodeNumber: epNum,
        totalEpisodes: episodes.length || null,
        mode,
        providerName: resolved.providerName,
      });

      console.log('Player launched. Keeping local stream proxy active — press Ctrl+C when done watching.');
      process.once('SIGINT', () => {
        stopProxy();
        process.exit(0);
      });
      await new Promise(() => {}); // Keep local proxy alive for player
      return 0;
    }

    console.error(cmd ? `Unknown command "${cmd}". Run "ani-ex --help" for usage.` : 'Missing command or unknown flag. Run "ani-ex --help" for usage.');
    return 1;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  } finally {
    stopProxy();
  }
}
