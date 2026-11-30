import express from 'express';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOWNLOAD_DIR = process.env.DOWNLOAD_DIR || path.join(ROOT, 'downloads');
const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const PORT = Number(process.env.API_PORT || 3001);
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT || 2);
// YouTube extraction needs a JS runtime for full format coverage; reuse the Node running this server
// --encoding: yt-dlp otherwise encodes output with the Windows locale and silently drops
// characters such as the fullwidth ： ⧸ ＂ it puts in filenames, breaking the reported path.
const JS_RUNTIME = ['--encoding', 'utf-8', '--js-runtimes', `node:${process.execPath}`];

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

const app = express();
app.use(express.json());

// ---------- helpers ----------

const ALLOWED_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];

function validateUrl(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return null;
  return u.toString();
}

// Force yt-dlp (Python) to write UTF-8; on Windows it otherwise uses the console code page and
// mangles characters like the fullwidth ： ⧸ ＂ it substitutes into filenames.
const SPAWN_OPTS = {
  windowsHide: true,
  env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
};

function spawnUtf8(cmd, args) {
  const proc = spawn(cmd, args, SPAWN_OPTS);
  proc.stdout.setEncoding('utf8'); // decode multi-byte chars split across chunks correctly
  proc.stderr.setEncoding('utf8');
  return proc;
}

/** Run a command and collect its output (no shell, args passed as an array). */
function run(cmd, args) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let proc;
    try {
      proc = spawnUtf8(cmd, args);
    } catch (err) {
      return resolve({ code: -1, stdout, stderr: String(err) });
    }
    proc.stdout.on('data', (d) => (stdout += d));
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', (err) => resolve({ code: -1, stdout, stderr: String(err) }));
    proc.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function lastError(stderr) {
  const lines = stderr.split(/\r?\n/).filter((l) => l.trim());
  const err = lines.reverse().find((l) => l.includes('ERROR'));
  return (err || lines[0] || 'Unknown error').replace(/^ERROR:\s*/, '');
}

function pickThumb(item) {
  if (item.thumbnail) return item.thumbnail;
  if (Array.isArray(item.thumbnails) && item.thumbnails.length) {
    return item.thumbnails[item.thumbnails.length - 1].url;
  }
  return item.id ? `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg` : null;
}

// ---------- routes: health + info ----------

app.get('/api/health', async (_req, res) => {
  const [y, f] = await Promise.all([run(YTDLP, ['--version']), run(FFMPEG, ['-version'])]);
  res.json({
    ytdlp: y.code === 0 ? y.stdout.trim() : null,
    ffmpeg: f.code === 0 ? f.stdout.split('\n')[0].trim() : null,
    downloadDir: DOWNLOAD_DIR,
  });
});

app.get('/api/info', async (req, res) => {
  const url = validateUrl(req.query.url);
  if (!url) return res.status(400).json({ error: 'Please enter a valid YouTube URL.' });

  const { code, stdout, stderr } = await run(YTDLP, [
    '-J',
    '--flat-playlist',
    '--no-warnings',
    ...JS_RUNTIME,
    '--',
    url,
  ]);
  if (code !== 0) {
    const msg = code === -1 ? `Could not run yt-dlp (${YTDLP}). Is it installed?` : lastError(stderr);
    return res.status(502).json({ error: msg });
  }

  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    return res.status(502).json({ error: 'Could not parse yt-dlp output.' });
  }

  if (data._type === 'playlist') {
    const entries = (data.entries || [])
      .filter((e) => e && e.id)
      .map((e) => ({
        id: e.id,
        title: e.title || e.id,
        // private/deleted entries come back with no title or a placeholder; they can't be downloaded
        unavailable: !e.title || /^\[(private|deleted) video\]$/i.test(e.title),
        duration: e.duration ?? null,
        uploader: e.uploader || e.channel || null,
        thumbnail: pickThumb(e),
        url: e.url?.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
      }));
    return res.json({
      type: 'playlist',
      id: data.id,
      title: data.title,
      uploader: data.uploader || data.channel || null,
      entries,
    });
  }

  const heights = [
    ...new Set(
      (data.formats || [])
        .filter((f) => f.vcodec && f.vcodec !== 'none' && f.ext !== 'mhtml') // skip storyboards/audio
        .map((f) => f.height)
        .filter((h) => Number.isFinite(h) && h >= 144)
    ),
  ].sort((a, b) => b - a);

  res.json({
    type: 'video',
    id: data.id,
    title: data.title,
    uploader: data.uploader || data.channel || null,
    duration: data.duration ?? null,
    thumbnail: pickThumb(data),
    url: data.webpage_url || url,
    heights,
  });
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const type = req.query.type === 'playlist' ? 'playlist' : 'video';
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  if (!q) return res.status(400).json({ error: 'Enter something to search for.' });
  if (q.length > 200) return res.status(400).json({ error: 'Search is too long.' });

  // Videos: yt-dlp's ytsearchN: prefix. Playlists: YouTube results page with the "Playlist" filter.
  const target =
    type === 'video'
      ? `ytsearch${limit}:${q}`
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAw%3D%3D`;
  const args = ['-J', '--flat-playlist', '--no-warnings', ...JS_RUNTIME];
  if (type === 'playlist') args.push('--playlist-end', String(limit));
  args.push('--', target);

  const { code, stdout, stderr } = await run(YTDLP, args);
  if (code !== 0) {
    const msg = code === -1 ? `Could not run yt-dlp (${YTDLP}). Is it installed?` : lastError(stderr);
    return res.status(502).json({ error: msg });
  }
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    return res.status(502).json({ error: 'Could not parse yt-dlp output.' });
  }

  const results = (data.entries || [])
    .filter((e) => e && e.id && e.url)
    .filter((e) => (type === 'playlist' ? e.ie_key === 'YoutubeTab' : e.ie_key === 'Youtube'))
    .map((e) => ({
      type,
      id: e.id,
      title: e.title || e.id,
      url: e.url,
      channel: e.channel || e.uploader || null,
      duration: e.duration ?? null,
      views: e.view_count ?? null,
      live: e.live_status === 'is_live',
      thumbnail: pickThumb(e),
    }));
  res.json({ query: q, type, results, hasMore: results.length >= limit && limit < 100 });
});

// ---------- download jobs ----------

/** @type {Map<string, any>} */
const jobs = new Map();
const queue = [];
let active = 0;

function publicJob(j) {
  const { proc, ...rest } = j;
  return rest;
}

/** Turn a user-supplied folder name into a single safe path segment (or '' for none). */
function safeFolder(name) {
  return String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/%/g, '%%') // literal % in yt-dlp's output template
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
}

function buildArgs(job) {
  const dir = job.folder ? path.join(DOWNLOAD_DIR, job.folder) : DOWNLOAD_DIR;
  const outTpl = path.join(dir, '%(title).150B [%(id)s].%(ext)s');
  const args = [
    '--newline',
    '--no-playlist',
    '--no-warnings',
    ...JS_RUNTIME,
    '--progress',
    '--progress-template',
    'download:PROG|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
    '--print',
    'after_move:FILE|%(filepath)s',
    '-o',
    outTpl,
  ];
  if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', process.env.FFMPEG_PATH);

  if (job.format === 'mp3') {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    const q = job.quality;
    const fmt =
      q && q !== 'best'
        ? `bv*[height<=${Number(q)}]+ba/b[height<=${Number(q)}]`
        : 'bv*+ba/b';
    // Highest resolution first; at equal resolution prefer H.264 + AAC for broad player support
    args.push('-f', fmt, '-S', 'res,vcodec:h264,acodec:m4a', '--merge-output-format', 'mp4');
  }
  args.push('--', job.url);
  return args;
}

const num = (v) => (v === 'NA' || v === 'None' || v === '' ? null : Number(v));

function startJob(job) {
  active++;
  job.status = 'downloading';
  job.startedAt = Date.now();
  let stderr = '';
  let streamIndex = 0;
  let lastPct = 0;

  const proc = spawnUtf8(YTDLP, buildArgs(job));
  job.proc = proc;

  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const line of lines) {
      if (line.startsWith('PROG|')) {
        const [, done, total, estimate, speed, eta] = line.split('|');
        const t = num(total) ?? num(estimate);
        const d = num(done);
        if (t && d != null) {
          const pct = Math.min(100, (d / t) * 100);
          // video+audio are downloaded as two streams; progress resets for the second
          if (pct + 5 < lastPct) streamIndex++;
          lastPct = pct;
          job.progress = pct;
          job.stream = streamIndex;
        }
        job.speed = num(speed);
        job.eta = num(eta);
        if (job.progress >= 100) job.status = 'processing';
        else job.status = 'downloading';
      } else if (line.startsWith('FILE|')) {
        job.file = line.slice(5).trim();
      }
    }
  });
  proc.stderr.on('data', (d) => (stderr += d));

  const finish = (code, err) => {
    active--;
    job.proc = undefined;
    job.finishedAt = Date.now();
    if (job.status === 'cancelled') {
      // leave as cancelled
    } else if (code === 0 && job.file && fs.existsSync(job.file)) {
      job.status = 'done';
      job.progress = 100;
      job.filename = path.basename(job.file);
      job.size = fs.statSync(job.file).size;
    } else {
      job.status = 'error';
      job.error = err
        ? `Could not run yt-dlp: ${err.message}`
        : code === 0
          ? `Download finished but the output file could not be found (${job.file || 'no path reported'})`
          : lastError(stderr);
    }
    pump();
  };
  proc.on('error', (err) => finish(-1, err));
  proc.on('close', (code) => {
    if (job.finishedAt) return; // already handled by 'error'
    finish(code);
  });
}

function pump() {
  while (active < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    if (job.status === 'queued') startJob(job);
  }
}

app.post('/api/downloads', (req, res) => {
  const { items, format = 'mp4', quality = 'best' } = req.body || {};
  const folder = safeFolder(req.body?.folder);
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'No items to download.' });
  }
  if (!['mp4', 'mp3'].includes(format)) return res.status(400).json({ error: 'Invalid format.' });
  if (quality !== 'best' && !/^\d{3,4}$/.test(String(quality))) {
    return res.status(400).json({ error: 'Invalid quality.' });
  }

  const created = [];
  // Skip duplicates (playlists can list a video twice) and anything already queued/running
  // with the same settings: two yt-dlp processes writing the same file would collide.
  const key = (u, f = folder) => `${u}|${format}|${format === 'mp3' ? '' : quality}|${f}`;
  const busy = new Set(
    [...jobs.values()]
      .filter((j) => ['queued', 'downloading', 'processing'].includes(j.status))
      .map((j) => key(j.url, j.folder))
  );
  for (const item of items.slice(0, 500)) {
    const url = validateUrl(item?.url);
    if (!url || busy.has(key(url))) continue;
    busy.add(key(url));
    const job = {
      id: randomUUID(),
      url,
      title: String(item.title || url).slice(0, 300),
      thumbnail: item.thumbnail || null,
      format,
      folder,
      quality: format === 'mp3' ? null : String(quality),
      status: 'queued',
      progress: 0,
      stream: 0,
      speed: null,
      eta: null,
      createdAt: Date.now(),
    };
    jobs.set(job.id, job);
    queue.push(job);
    created.push(publicJob(job));
  }
  if (!created.length) {
    return res.status(400).json({ error: 'Nothing new to download (invalid URLs or already in the queue).' });
  }
  pump();
  res.status(201).json({ jobs: created });
});

app.get('/api/downloads', (_req, res) => {
  res.json({
    jobs: [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map(publicJob),
  });
});

app.delete('/api/downloads/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  if (job.status === 'queued' || job.status === 'downloading' || job.status === 'processing') {
    job.status = 'cancelled';
    job.proc?.kill();
    return res.json({ job: publicJob(job) });
  }
  jobs.delete(job.id); // finished jobs: remove from the list (file stays on disk)
  res.json({ removed: true });
});

app.get('/api/files/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || job.status !== 'done' || !job.file) return res.status(404).send('File not available');
  // only serve files inside the download directory
  const resolved = path.resolve(job.file);
  if (!resolved.startsWith(path.resolve(DOWNLOAD_DIR) + path.sep) || !fs.existsSync(resolved)) {
    return res.status(404).send('File not available');
  }
  res.download(resolved, path.basename(resolved));
});

// ---------- serve built frontend (npm start) ----------

const dist = path.join(ROOT, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`Saving files to ${DOWNLOAD_DIR}`);
});
