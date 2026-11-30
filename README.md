# YoutubeVideoDownloader

A React (Vite) + Express app that wraps [yt-dlp](https://github.com/yt-dlp/yt-dlp) to download
YouTube videos and whole playlists as MP4 or MP3.

## Features

- **Search YouTube** for videos or playlists, or paste a video / playlist link
- **Playlists**: pick which videos to download (private/deleted entries are skipped automatically)
- **MP4** with a quality cap (prefers H.264 + AAC for broad player support) or **MP3** audio
- **Folders**: save a batch into a named folder; playlists default to their own title
- **Download queue** with live progress, speed and ETA, 2 downloads at a time, cancel/remove
- Responsive layout that works on phones, with light and dark themes

## Requirements

- Node 18+
- `yt-dlp` and `ffmpeg` on your PATH:

```powershell
winget install yt-dlp.yt-dlp Gyan.FFmpeg
```

Or point to them with the `YTDLP_PATH` / `FFMPEG_PATH` environment variables.

## Run

```powershell
npm install
npm run dev        # web on http://localhost:5180, API on :3001
```

`npm start` builds the frontend and serves everything from the API server on :3001.

Files are saved to `./downloads` (override with `DOWNLOAD_DIR`). Use **Save** in the
queue to pull a finished file into your browser's downloads folder.

| Env var | Default | |
|---|---|---|
| `API_PORT` | 3001 | Backend port |
| `MAX_CONCURRENT` | 2 | Parallel downloads |
| `DOWNLOAD_DIR` | `./downloads` | Output folder |
| `YTDLP_PATH` | `yt-dlp` | yt-dlp executable |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg executable |

Keep yt-dlp up to date (`winget upgrade yt-dlp.yt-dlp`); YouTube changes often.

The API listens on `127.0.0.1` only and has no authentication, so it is meant for local use.

Only download content you have the rights to, and respect YouTube's Terms of Service.
