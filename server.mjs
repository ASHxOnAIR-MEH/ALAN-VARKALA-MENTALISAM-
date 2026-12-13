import { createServer } from 'node:http';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';

import { session, shared } from './session.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const pass = process.env.HUM_PASSWORD;
const videosKey = process.env.YOUTUBE_API_KEY;
const configuredGuestLink = process.env.HUM_SPECTATOR_URL;
const port = Number(process.env.PORT || 8787);
const guestLink = configuredGuestLink ? URL.parse(configuredGuestLink) : null;
if (configuredGuestLink && (!guestLink || !['http:', 'https:'].includes(guestLink.protocol) ||
  guestLink.username || guestLink.password || guestLink.pathname !== '/' || guestLink.search || guestLink.hash)) {
  throw new Error('Set HUM_SPECTATOR_URL to an address such as https://your-domain.example.');
}
const assets = new Map([
  ['/', ['guest.html', 'text/html']], ['/go', ['go.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']],
  ['/hum.webmanifest', ['hum.webmanifest', 'application/manifest+json']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']], ['/sw.js', ['sw.js', 'text/javascript']],
  ['/icon-192.png', ['icon-192.png', 'image/png']], ['/icon-512.png', ['icon-512.png', 'image/png']],
]);
const lifetime = 20 * 60_000;

function matches(value) {
  const actual = Buffer.from(value ?? '');
  const expected = Buffer.from(`Bearer ${pass}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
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
    if (route.startsWith('/api/control/')) {
      if (!pass || pass.length < 16) return reply(503, { error: 'Set HUM_PASSWORD to at least 16 characters on the host.' });
      if (!matches(req.headers.authorization)) return reply(401, { error: 'Enter the performer passphrase.' });
    }
    if (route === '/api/control/new' && req.method === 'POST') {
      await session((_, now) => ({ next: { id: randomUUID(), guests: {}, expires: now + lifetime } }));
      return reply(200, {});
    }
    if (route === '/api/control/status' && req.method === 'GET') {
      const result = await session((live, now) => {
        const guests = Object.entries(live?.guests ?? {}).filter(([, guest]) => now - guest.seen < 6000);
        return { result: { active: Boolean(live), count: guests.length, locked: Boolean(live?.locked),
          online: guests.some(([ticket]) => ticket === live.locked), sent: Boolean(live?.video) } };
      });
      const localLinks = shared ? [] : Object.values(networkInterfaces()).flat()
        .filter(address => address.family === 'IPv4' && !address.internal)
        .map(address => `http://${address.address}${port === 80 ? '' : `:${port}`}`);
      return reply(200, { ...result, guestOrigin: guestLink?.origin, localLinks });
    }
    if (route === '/api/guest/join' && req.method === 'POST') {
      const result = await session((live, now) => {
        if (!live || live.locked) return { result: {} };
        const guests = Object.fromEntries(Object.entries(live.guests).filter(([, guest]) => now - guest.seen < 30_000));
        if (Object.keys(guests).length >= 50) return { result: {} };
        let code;
        do { code = String(randomInt(100, 1000)); } while (Object.values(guests).some(guest => guest.code === code));
        const ticket = randomUUID();
        guests[ticket] = { code, seen: now };
        return { next: { ...live, guests }, result: { ticket, code } };
      });
      return reply(200, result);
    }
    if (route === '/api/guest/status' && req.method === 'GET') {
      const ticket = req.headers.authorization;
      const result = await session((live, now) => {
        if (!live || !Object.hasOwn(live.guests, ticket)) return { result: { expired: true } };
        const guest = live.guests[ticket];
        const paired = live.locked === ticket;
        const next = now - guest.seen >= 2500 ? { ...live, guests: { ...live.guests, [ticket]: { ...guest, seen: now } } } : undefined;
        return { next, result: { paired, video: paired ? live.video : undefined } };
      });
      return reply(200, result);
    }
    if (route === '/api/control/lock' && req.method === 'POST') {
      const { code } = await body(req);
      const error = await session((live, now) => {
        if (!live || live.locked) return { result: 'Start a new performance to pair another phone.' };
        const found = Object.entries(live.guests).find(([, guest]) => guest.code === code && now - guest.seen < 6000);
        if (!found) return { result: 'That code is unavailable. Keep the spectator page open.' };
        return { next: { ...live, locked: found[0] } };
      });
      return error ? reply(409, { error }) : reply(200, {});
    }
    if (route === '/api/control/save' && req.method === 'POST') {
      const { song, videoUrl } = await body(req);
      const title = typeof song === 'string' ? song.trim() : '';
      if (!title || title.length > 160) return reply(400, { error: 'Enter a song title up to 160 characters.' });
      const id = await session(live => ({ result: live?.locked && !live.video ? live.id : null }));
      if (!id) return reply(409, { error: 'Pair a spectator for a new reveal first.' });
      let video;
      if (videoUrl) {
        const link = URL.parse(videoUrl);
        if (link?.protocol === 'https:' && ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(link.hostname) && link.pathname === '/watch') video = link.searchParams.get('v');
        if (link?.protocol === 'https:' && link.hostname === 'youtu.be') video = link.pathname.slice(1);
        if (!/^[\w-]{11}$/.test(video ?? '')) return reply(400, { error: 'Enter a valid YouTube video link.' });
      } else {
        video = await findVideo(title);
      }
      const saved = await session(live => live?.id === id && !live.video
        ? { next: { ...live, video }, result: true } : { result: false });
      if (!saved) return reply(409, { error: 'This performance changed during the search.' });
      return reply(200, {});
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
