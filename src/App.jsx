import { useEffect, useMemo, useState } from 'react';
import { api, formatBytes, formatDuration, formatViews, looksLikeUrl } from './api.js';

const QUALITIES = [2160, 1440, 1080, 720, 480, 360, 240, 144];
const PAGE = 20;

export default function App() {
  const [health, setHealth] = useState(null);
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const [format, setFormat] = useState('mp4');
  const [quality, setQuality] = useState('best');
  const [jobs, setJobs] = useState([]);
  // search: { query, type, results, hasMore }
  const [search, setSearch] = useState(null);
  const [searchType, setSearchType] = useState('video');
  const [searching, setSearching] = useState(false);
  const [folder, setFolder] = useState('');

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ ytdlp: null, ffmpeg: null, offline: true }));
  }, []);

  // Poll download queue
  useEffect(() => {
    let stop = false;
    const tick = () =>
      api
        .listJobs()
        .then((d) => !stop && setJobs(d.jobs))
        .catch(() => {});
    tick();
    const t = setInterval(tick, 1000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  async function loadUrl(link) {
    let u = link.trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    setLoading(true);
    setError('');
    setInfo(null);
    try {
      const data = await api.info(u);
      setInfo(data);
      setQuality('best');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function runSearch(query, type, limit = PAGE) {
    setSearching(true);
    setLoading(limit === PAGE); // full spinner only for a fresh search, not "load more"
    setError('');
    if (limit === PAGE) setInfo(null);
    try {
      const data = await api.search(query, type, limit);
      setSearch(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
      setLoading(false);
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    const v = url.trim();
    if (!v) return;
    if (looksLikeUrl(v)) loadUrl(v);
    else runSearch(v, searchType);
  }

  function changeSearchType(type) {
    setSearchType(type);
    if (search) runSearch(search.query, type);
  }

  const isUrlInput = looksLikeUrl(url);

  // defaultFolder: used when the folder box is empty (playlists default to their own title)
  async function download(items, defaultFolder = '') {
    setError('');
    try {
      await api.startDownloads(items, format, quality, folder.trim() || defaultFolder);
      const d = await api.listJobs();
      setJobs(d.jobs);
    } catch (err) {
      setError(err.message);
    }
  }

  const qualityOptions = useMemo(() => {
    if (info?.type === 'video' && info.heights?.length) return info.heights;
    return QUALITIES;
  }, [info]);

  return (
    <div className="app">
      <header className="header">
        <div className="logo" aria-hidden>
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path fill="currentColor" d="M12 3v10.6l3.3-3.3 1.4 1.4L12 16.4l-4.7-4.7 1.4-1.4L12 13.6V3h0zM5 18h14v2H5z" />
          </svg>
        </div>
        <div>
          <h1>YT Downloader</h1>
          <p className="sub">Download videos and full playlists as MP4 or MP3</p>
        </div>
      </header>

      <HealthBanner health={health} />

      <form className="search" onSubmit={onSubmit}>
        <div className="search-field">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden className="search-icon">
            <path
              fill="currentColor"
              d={
                isUrlInput
                  ? 'M10.6 13.4a1 1 0 0 1 0-1.4l3-3a1 1 0 1 1 1.4 1.4l-3 3a1 1 0 0 1-1.4 0zM8 18a4 4 0 0 1-2.8-6.8l2-2a1 1 0 1 1 1.4 1.4l-2 2A2 2 0 0 0 9.4 15.4l2-2a1 1 0 1 1 1.4 1.4l-2 2A4 4 0 0 1 8 18zm8.8-5.2a1 1 0 0 1-.7-1.7l2-2A2 2 0 0 0 15.3 6.3l-2 2a1 1 0 1 1-1.4-1.4l2-2a4 4 0 0 1 5.6 5.6l-2 2a1 1 0 0 1-.7.3z'
                  : 'M10 4a6 6 0 1 0 3.5 10.9l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0 0 10 4zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8z'
              }
            />
          </svg>
          <input
            type="text"
            placeholder="Search YouTube, or paste a video or playlist link…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Search or YouTube URL"
            autoComplete="off"
          />
        </div>
        <button type="submit" className="btn primary" disabled={loading || !url.trim()}>
          {loading ? <span className="spinner" /> : isUrlInput ? 'Fetch' : 'Search'}
        </button>
      </form>

      <div className="options">
        <div className="segmented" role="radiogroup" aria-label="Format">
          {[
            ['mp4', 'Video (MP4)'],
            ['mp3', 'Audio (MP3)'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              role="radio"
              aria-checked={format === val}
              className={format === val ? 'active' : ''}
              onClick={() => setFormat(val)}
            >
              {label}
            </button>
          ))}
        </div>
        {format === 'mp4' && (
          <label className="select">
            Quality
            <select value={quality} onChange={(e) => setQuality(e.target.value)}>
              <option value="best">Best available</option>
              {qualityOptions.map((h) => (
                <option key={h} value={h}>
                  {h}p{h >= 2160 ? ' (4K)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="select folder">
          Folder
          <input
            className="filter"
            placeholder={info?.type === 'playlist' ? info.title : 'downloads (top level)'}
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            aria-label="Save into folder"
          />
        </label>
      </div>

      {error && <div className="alert error">{error}</div>}

      {info && search && (
        <button className="back" onClick={() => setInfo(null)}>
          ← Back to results for “{search.query}”
        </button>
      )}
      {info?.type === 'video' && <VideoCard info={info} onDownload={download} />}
      {info?.type === 'playlist' && <PlaylistView info={info} onDownload={download} />}
      {!info && search && (
        <SearchResults
          search={search}
          searchType={searchType}
          onTypeChange={changeSearchType}
          searching={searching}
          onOpen={(r) => loadUrl(r.url)}
          onDownload={download}
          onMore={() => runSearch(search.query, search.type, search.results.length + PAGE)}
        />
      )}

      <Queue jobs={jobs} setJobs={setJobs} />
    </div>
  );
}

function SearchResults({ search, searchType, onTypeChange, searching, onOpen, onDownload, onMore }) {
  const [selected, setSelected] = useState(new Set());
  const [queuedIds, setQueuedIds] = useState(new Set());
  const isVideo = search.type === 'video';

  // reset selection for a new query or type, but keep it when "load more" appends results
  useEffect(() => {
    setSelected(new Set());
  }, [search.query, search.type]);

  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const queue = (rows) => {
    onDownload(rows.map((r) => ({ url: r.url, title: r.title, thumbnail: r.thumbnail })));
    setQueuedIds((s) => new Set([...s, ...rows.map((r) => r.id)]));
  };

  const chosen = search.results.filter((r) => selected.has(r.id));

  return (
    <section className="card">
      <div className="pl-head">
        <div>
          <span className="badge">Search</span>
          <h2>Results for “{search.query}”</h2>
          <p className="meta">
            {search.results.length} {isVideo ? 'videos' : 'playlists'}
            {searching && ' · loading…'}
          </p>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Search type">
          {[
            ['video', 'Videos'],
            ['playlist', 'Playlists'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              role="radio"
              aria-checked={searchType === val}
              className={searchType === val ? 'active' : ''}
              disabled={searching}
              onClick={() => onTypeChange(val)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isVideo && search.results.length > 0 && (
        <div className="pl-tools">
          <label className="check">
            <input
              type="checkbox"
              checked={chosen.length === search.results.length}
              onChange={() =>
                setSelected(
                  chosen.length === search.results.length ? new Set() : new Set(search.results.map((r) => r.id))
                )
              }
            />
            Select all
          </label>
          <button className="btn primary sm" disabled={!chosen.length} onClick={() => queue(chosen)}>
            Download {chosen.length || ''} selected
          </button>
        </div>
      )}

      <ul className="results">
        {search.results.map((r) => (
          <li key={r.id} className={selected.has(r.id) ? 'sel' : ''}>
            {isVideo && (
              <input
                type="checkbox"
                checked={selected.has(r.id)}
                onChange={() => toggle(r.id)}
                aria-label={`Select ${r.title}`}
              />
            )}
            <button className="res-thumb" onClick={() => onOpen(r)} title="Show details">
              {r.thumbnail ? <img src={r.thumbnail} alt="" loading="lazy" /> : <span />}
              {isVideo && r.duration != null && <span className="res-dur">{formatDuration(r.duration)}</span>}
              {r.live && <span className="res-dur live">LIVE</span>}
              {!isVideo && <span className="res-dur">Playlist</span>}
            </button>
            <div className="res-body">
              <button className="res-title" onClick={() => onOpen(r)}>
                {r.title}
              </button>
              <p className="meta">{[r.channel, formatViews(r.views)].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="res-actions">
              {isVideo ? (
                <button className="btn primary sm" onClick={() => queue([r])} disabled={r.live}>
                  {queuedIds.has(r.id) ? 'Queued ✓' : 'Download'}
                </button>
              ) : (
                <button className="btn primary sm" onClick={() => onOpen(r)}>
                  Open
                </button>
              )}
            </div>
          </li>
        ))}
        {!search.results.length && <li className="empty">No results.</li>}
      </ul>

      {search.hasMore && (
        <div className="more">
          <button className="btn ghost" onClick={onMore} disabled={searching}>
            {searching ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </section>
  );
}

function HealthBanner({ health }) {
  if (!health) return null;
  if (health.offline)
    return <div className="alert error">Can't reach the backend. Start it with <code>npm run dev</code>.</div>;
  const missing = [];
  if (!health.ytdlp) missing.push('yt-dlp');
  if (!health.ffmpeg) missing.push('ffmpeg');
  if (!missing.length) return null;
  return (
    <div className="alert warn">
      <strong>{missing.join(' and ')} not found.</strong>{' '}
      {!health.ytdlp && 'yt-dlp is required for all downloads. '}
      {!health.ffmpeg && 'ffmpeg is needed to merge HD video and convert to MP3. '}
      Install with <code>winget install yt-dlp.yt-dlp Gyan.FFmpeg</code> and restart the server.
    </div>
  );
}

function VideoCard({ info, onDownload }) {
  return (
    <section className="card video">
      {info.thumbnail && <img src={info.thumbnail} alt="" className="thumb-lg" />}
      <div className="video-body">
        <h2>{info.title}</h2>
        <p className="meta">
          {info.uploader}
          {info.duration ? ` · ${formatDuration(info.duration)}` : ''}
        </p>
        <button
          className="btn primary"
          onClick={() => onDownload([{ url: info.url, title: info.title, thumbnail: info.thumbnail }])}
        >
          Download
        </button>
      </div>
    </section>
  );
}

function PlaylistView({ info, onDownload }) {
  const available = (list) => list.filter((e) => !e.unavailable);
  const [selected, setSelected] = useState(() => new Set(available(info.entries).map((e) => e.id)));
  const [filter, setFilter] = useState('');

  useEffect(() => setSelected(new Set(available(info.entries).map((e) => e.id))), [info]);

  const visible = info.entries.filter((e) => e.title.toLowerCase().includes(filter.toLowerCase()));
  const selectable = available(visible);
  const allVisibleSelected = selectable.length > 0 && selectable.every((e) => selected.has(e.id));
  const unavailableCount = info.entries.length - available(info.entries).length;

  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const toggleAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      selectable.forEach((e) => (allVisibleSelected ? n.delete(e.id) : n.add(e.id)));
      return n;
    });

  const items = info.entries
    .filter((e) => selected.has(e.id))
    .map((e) => ({ url: e.url, title: e.title, thumbnail: e.thumbnail }));

  return (
    <section className="card">
      <div className="pl-head">
        <div>
          <span className="badge">Playlist</span>
          <h2>{info.title}</h2>
          <p className="meta">
            {info.uploader ? `${info.uploader} · ` : ''}
            {info.entries.length} videos
            {unavailableCount > 0 && ` · ${unavailableCount} unavailable`}
          </p>
        </div>
        <button className="btn primary" disabled={!items.length} onClick={() => onDownload(items, info.title)}>
          Download {items.length} selected
        </button>
      </div>

      <div className="pl-tools">
        <label className="check">
          <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} />
          Select all{filter ? ' shown' : ''}
        </label>
        <input
          className="filter"
          placeholder="Filter by title…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <ul className="pl-list">
        {visible.map((e, i) => (
          <li key={`${e.id}-${i}`} className={selected.has(e.id) ? 'sel' : ''}>
            <label>
              <input
                type="checkbox"
                checked={selected.has(e.id)}
                disabled={e.unavailable}
                onChange={() => toggle(e.id)}
              />
              <span className="idx">{info.entries.indexOf(e) + 1}</span>
              {e.thumbnail && <img src={e.thumbnail} alt="" loading="lazy" className="thumb-sm" />}
              <span className="pl-title">
                {e.unavailable ? <em className="unavail">Private or deleted video</em> : e.title}
              </span>
              <span className="dur">{formatDuration(e.duration)}</span>
            </label>
          </li>
        ))}
        {!visible.length && <li className="empty">No videos match “{filter}”.</li>}
      </ul>
    </section>
  );
}

const STATUS_LABEL = {
  queued: 'Queued',
  downloading: 'Downloading',
  processing: 'Processing',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
};

function Queue({ jobs, setJobs }) {
  // hide the floating "Downloads" button while the queue itself is on screen
  const [queueVisible, setQueueVisible] = useState(false);
  const hasJobs = jobs.length > 0;
  useEffect(() => {
    const el = document.getElementById('queue');
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setQueueVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [hasJobs]);
  if (!hasJobs) return null;
  const finished = jobs.filter((j) => ['done', 'error', 'cancelled'].includes(j.status));
  const activeCount = jobs.length - finished.length;

  async function remove(id) {
    await api.removeJob(id).catch(() => {});
    const d = await api.listJobs().catch(() => null);
    if (d) setJobs(d.jobs);
  }
  async function clearFinished() {
    await Promise.all(finished.map((j) => api.removeJob(j.id).catch(() => {})));
    const d = await api.listJobs().catch(() => null);
    if (d) setJobs(d.jobs);
  }

  return (
    <>
    <section className="card queue" id="queue">
      <div className="q-head">
        <h2>
          Downloads <span className="count">{activeCount ? `${activeCount} active` : 'all finished'}</span>
        </h2>
        {finished.length > 0 && (
          <button className="btn ghost" onClick={clearFinished}>
            Clear finished
          </button>
        )}
      </div>
      <ul className="q-list">
        {jobs.map((j) => (
          <li key={j.id} className={`job ${j.status}`}>
            {j.thumbnail ? <img src={j.thumbnail} alt="" className="thumb-sm" /> : <div className="thumb-sm" />}
            <div className="job-main">
              <div className="job-title" title={j.title}>
                {j.title}
              </div>
              <div className="bar">
                <div style={{ width: `${j.status === 'done' ? 100 : j.progress || 0}%` }} />
              </div>
              <div className="job-meta">
                <span className={`status ${j.status}`}>{STATUS_LABEL[j.status]}</span>
                <span>{j.format === 'mp3' ? 'MP3' : `MP4 ${j.quality === 'best' ? 'best' : j.quality + 'p'}`}</span>
                {j.folder && <span title="Folder">📁 {j.folder.replace(/%%/g, '%')}</span>}
                {j.status === 'downloading' && (
                  <>
                    <span>{Math.floor(j.progress)}%</span>
                    {j.format === 'mp4' && j.stream > 0 && <span>audio</span>}
                    {j.speed && <span>{formatBytes(j.speed)}/s</span>}
                    {j.eta != null && <span>{formatDuration(j.eta)} left</span>}
                  </>
                )}
                {j.status === 'done' && j.size && <span>{formatBytes(j.size)}</span>}
                {j.status === 'error' && <span className="err-text" title={j.error}>{j.error}</span>}
              </div>
            </div>
            <div className="job-actions">
              {j.status === 'done' && (
                <a className="btn primary sm" href={api.fileUrl(j.id)} download>
                  Save
                </a>
              )}
              <button
                className="btn ghost sm"
                onClick={() => remove(j.id)}
                title={finished.includes(j) ? 'Remove from list' : 'Cancel'}
              >
                {finished.includes(j) ? 'Remove' : 'Cancel'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
    {activeCount > 0 && !queueVisible && (
      <a className="queue-fab" href="#queue" aria-label={`Downloads: ${activeCount} active`}>
        <span className="fab-dot" /> Downloads <b>{activeCount}</b>
      </a>
    )}
    </>
  );
}
