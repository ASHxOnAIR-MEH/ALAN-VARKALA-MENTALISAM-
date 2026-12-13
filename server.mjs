import { createServer } from 'node:http';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';

import { session, shared } from './session.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const videosKey = process.env.YOUTUBE_API_KEY;
const configuredGuestLink = process.env.HUM_SPECTATOR_URL;
const port = Number(process.env.PORT || 8787);
const guestLink = configuredGuestLink ? URL.parse(configuredGuestLink) : null;
if (configuredGuestLink && (!guestLink || !['http:', 'https:'].includes(guestLink.protocol) ||
  guestLink.username || guestLink.password || guestLink.pathname !== '/' || guestLink.search || guestLink.hash)) {
  throw new Error('Set HUM_SPECTATOR_URL to an address such as https://your-domain.example.');
}
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/go', ['go.html', 'text/html']],
  ['/watch', ['guest.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']],
  ['/hum.webmanifest', ['hum.webmanifest', 'application/manifest+json']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']], ['/sw.js', ['sw.js', 'text/javascript']],
  ['/icon-192.png', ['icon-192.png', 'image/png']], ['/icon-512.png', ['icon-512.png', 'image/png']],
]);
const lifetime = 20 * 60_000;

function matches(actual, expected) {
  if (typeof expected !== 'string') return false;
  const provided = Buffer.from(actual ?? '');
  const saved = Buffer.from(expected);
  return provided.length === saved.length && timingSafeEqual(provided, saved);
}

async function body(req) {
  if (req.body !== undefined) {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (!raw || Buffer.byteLength(raw) > 2048) throw new Error('Invalid request size.');
    return JSON.parse(raw);
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 2048) throw new Error('Request is too large.');
  }
  return JSON.parse(raw || '{}');
}

async function findVideo(song) {
  if (!videosKey) throw new Error('Set YOUTUBE_API_KEY on the server to search for songs.');
  const query = new URLSearchParams({ part: 'snippet', q: song, type: 'video', order: 'relevance', maxResults: '1', key: videosKey });
  const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${query}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('YouTube search is unavailable. Check the API key and quota.');
  const video = (await response.json()).items?.[0];
  if (!/^[\w-]{11}$/.test(video?.id?.videoId ?? '')) throw new Error('No video found. Try adding the artist.');
  return video.id.videoId;
}

export async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname === '/api/hum'
    ? '/api/' + (req.query?.group ?? url.searchParams.get('group')) + '/' + (req.query?.action ?? url.searchParams.get('action'))
    : url.pathname;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const reply = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.method === 'GET' && assets.has(route)) {
      const [file, type] = assets.get(route);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return res.end(await readFile(join(root, 'public', file)));
    }
    if (route === '/api/control/new' && req.method === 'POST') {
      const secret = randomUUID();
      for (let attempt = 0; attempt < 12; attempt++) {
        const code = String(randomInt(1000, 10000));
        const created = await session(code, (live, now) => live ? { result: false } : {
          next: { secret, expires: now + lifetime }, result: true,
        });
        if (created) return reply(200, { code, secret });
      }
      return reply(503, { error: 'No code is available right now. Try again.' });
    }
    const data = req.method === 'POST' ? await body(req) : {};
    const code = req.method === 'POST' ? data.code : req.headers['x-hum-code'];
    if (!/^\d{4}$/.test(code ?? '')) return reply(400, { error: 'Enter a four-digit code.' });
    if (route === '/api/guest/join' && req.method === 'POST') {
      const ticket = randomUUID();
      const joined = await session(code, (live, now) => {
        if (!live || live.ticket || live.video) return {};
        return { next: { ...live, ticket, seen: now }, result: true };
      });
      return joined ? reply(200, { ticket }) : reply(409, { error: 'That code has expired or is already in use. Ask the performer for a new code.' });
    }
    if (route === '/api/guest/status' && req.method === 'GET') {
      const result = await session(code, (live, now) => {
        if (!matches(req.headers.authorization, live?.ticket)) return { result: { expired: true } };
        return { next: now - live.seen >= 4000 ? { ...live, seen: now } : undefined, result: { video: live.video } };
      });
      return reply(200, result);
    }
    if (route.startsWith('/api/control/')) {
      const secret = req.headers.authorization;
      const status = await session(code, (live, now) => ({ result: matches(secret, live?.secret) ? {
        joined: Boolean(live.ticket), online: now - live.seen < 12000, sent: Boolean(live.video),
      } : null }));
      if (!status) return reply(410, { error: 'This performance expired. Start a new one.' });
      if (route === '/api/control/status' && req.method === 'GET') {
        const localLinks = shared ? [] : Object.values(networkInterfaces()).flat()
          .filter(address => address.family === 'IPv4' && !address.internal)
          .map(address => `http://${address.address}${port === 80 ? '' : `:${port}`}`);
        return reply(200, { ...status, guestOrigin: guestLink?.origin, localLinks });
      }
      if (route === '/api/control/save' && req.method === 'POST') {
        if (!status.joined || status.sent) return reply(409, { error: 'A spectator must join before you can reveal.' });
        const { song, videoUrl } = data;
        const title = typeof song === 'string' ? song.trim() : '';
        const suppliedLink = typeof videoUrl === 'string' ? videoUrl.trim() : '';
        let video;
        if (suppliedLink) {
          const link = URL.parse(/^https?:\/\//i.test(suppliedLink) ? suppliedLink : `https://${suppliedLink}`);
          if (link?.protocol === 'https:' && ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(link.hostname)) {
            video = link.pathname === '/watch' ? link.searchParams.get('v') : link.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1];
          }
          if (link?.protocol === 'https:' && link.hostname === 'youtu.be') video = link.pathname.match(/^\/([\w-]{11})\/?$/)?.[1];
          if (!/^[\w-]{11}$/.test(video ?? '')) return reply(400, { error: 'Paste a link to a specific YouTube video.' });
        } else {
          if (!title || title.length > 160) return reply(400, { error: 'Enter a song title or paste a YouTube video link.' });
          video = await findVideo(title);
        }
        const saved = await session(code, live => matches(secret, live?.secret) && !live.video
          ? { next: { ...live, video }, result: true } : {});
        return saved ? reply(200, {}) : reply(409, { error: 'This performance changed during the search.' });
      }
    }
    return reply(404, { error: 'Page unavailable.' });
  } catch (error) {
    return reply(400, { error: error instanceof SyntaxError ? 'Invalid request.' : error.message });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = createServer(handleRequest);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Hum is running on port ${server.address().port}.`);
  });
}
