async function request(path, options) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  health: () => request('/api/health'),
  info: (url) => request(`/api/info?url=${encodeURIComponent(url)}`),
  search: (q, type, limit) =>
    request(`/api/search?q=${encodeURIComponent(q)}&type=${type}&limit=${limit}`),
  listJobs: () => request('/api/downloads'),
  startDownloads: (items, format, quality, folder) =>
    request('/api/downloads', {
      method: 'POST',
      body: JSON.stringify({ items, format, quality, folder }),
    }),
  removeJob: (id) => request(`/api/downloads/${id}`, { method: 'DELETE' }),
  fileUrl: (id) => `/api/files/${id}`,
};

export function formatDuration(sec) {
  if (sec == null) return '';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatViews(n) {
  if (n == null) return '';
  const fmt = (v, s) => `${v >= 10 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')}${s}`;
  if (n >= 1e9) return fmt(n / 1e9, 'B') + ' views';
  if (n >= 1e6) return fmt(n / 1e6, 'M') + ' views';
  if (n >= 1e3) return fmt(n / 1e3, 'K') + ' views';
  return `${n} views`;
}

/** True when the input looks like a link rather than a search query. */
export function looksLikeUrl(s) {
  return /^(https?:\/\/|www\.|m\.youtube\.|youtube\.com\/|youtu\.be\/)/i.test(s.trim());
}

export function formatBytes(b) {
  if (b == null) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (b >= 1024 && i < units.length - 1) {
    b /= 1024;
    i++;
  }
  return `${b.toFixed(i ? 1 : 0)} ${units[i]}`;
}
