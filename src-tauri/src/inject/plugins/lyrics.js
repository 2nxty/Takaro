// Synced lyrics — replaces the content of YouTube Music's Lyrics tab with time-synced lines.
// Providers (in order): Better Lyrics (cache-first public API) → LRCLIB. Falls back to plain text,
// and leaves YouTube Music's own lyrics alone when nothing is found.
// Results are kept on disk (IndexedDB, a few hundred songs) and the next song in the queue is
// looked up ahead of time, so lyrics show up at once instead of popping in.
// Inspired by ytmdesktop2's lyrics plugin (CC0) and Better Lyrics / LRCLIB.
(() => {
  const T = window.Takaro;
  if (!T) return;

  const CSS = `
    .tk-lyrics-on > :not(#tk-lyrics) { display: none !important; }
    #tk-lyrics { padding: 8px 0 120px; font-family: 'YouTube Sans', Roboto, sans-serif; }
    #tk-lyrics .tk-ly-line { padding: 6px 8px; margin: 2px 0; border-radius: 8px; font-size: 22px; line-height: 1.35;
      font-weight: 600; color: rgba(255,255,255,.38); cursor: pointer; transition: color .2s, background .2s; }
    #tk-lyrics .tk-ly-line:hover { color: rgba(255,255,255,.7); background: rgba(255,255,255,.04); }
    #tk-lyrics .tk-ly-line.active { color: #fff; }
    #tk-lyrics .tk-ly-line.past { color: rgba(255,255,255,.55); }
    #tk-lyrics.plain .tk-ly-line { color: rgba(255,255,255,.85); cursor: default; font-size: 18px; font-weight: 500; }
    #tk-lyrics .tk-ly-gap { height: 18px; }
    #tk-lyrics .tk-ly-source { margin: 24px 8px 0; font-size: 12px; color: rgba(255,255,255,.4); }
  `;

  // ── Parsers ──
  const parseLrc = (text) => {
    const lines = [];
    for (const raw of text.split(/\r?\n/)) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!stamps.length) continue;
      const words = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
      for (const m of stamps) lines.push({ t: Number(m[1]) * 60 + Number(m[2]), text: words });
    }
    return lines.sort((a, b) => a.t - b.t);
  };
  const ttmlTime = (v) => {
    if (!v) return NaN;
    if (/s$/.test(v)) return parseFloat(v);
    const p = v.split(':').map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : Number(v);
  };
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  // Plain-string TTML parsing (no DOMParser: the page enforces Trusted Types).
  const parseTtml = (ttml) => {
    const lines = [];
    for (const m of ttml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
      const begin = /\bbegin="([^"]+)"/.exec(m[1])?.[1];
      const text = decode(m[2].replace(/<span[^>]*ttm:role="x-bg"[^>]*>[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      const t = ttmlTime(begin);
      if (Number.isFinite(t)) lines.push({ t, text });
    }
    return lines.sort((a, b) => a.t - b.t);
  };

  // ── Providers ──
  const fetchJson = async (url, signal) => {
    const r = await fetch(url, { signal });
    if (!r.ok) return null;
    return r.json();
  };
  const betterLyrics = async (info, signal) => {
    const q = new URLSearchParams({ s: info.title, a: info.artist });
    if (info.duration) q.set('d', String(Math.round(info.duration)));
    if (info.videoId) q.set('videoId', info.videoId);
    if (info.album) q.set('al', info.album);
    const data = await fetchJson(`https://lyrics-api.boidu.dev/getLyrics?${q}`, signal).catch(() => null);
    const lines = data?.ttml ? parseTtml(data.ttml) : [];
    return lines.length ? { lines, synced: true, source: 'Better Lyrics' } : null;
  };
  const lrclib = async (info, signal) => {
    const q = new URLSearchParams({ track_name: info.title, artist_name: info.artist });
    if (info.album) q.set('album_name', info.album);
    if (info.duration) q.set('duration', String(Math.round(info.duration)));
    let hit = await fetchJson(`https://lrclib.net/api/get?${q}`, signal).catch(() => null);
    if (!hit?.syncedLyrics && !hit?.plainLyrics) {
      const results = await fetchJson(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: info.title, artist_name: info.artist })}`, signal).catch(() => null);
      const close = (results || []).filter((h) => !info.duration || Math.abs((h.duration || 0) - info.duration) <= 15);
      hit = close.find((h) => h.syncedLyrics) || close.find((h) => h.plainLyrics) || null;
    }
    if (hit?.syncedLyrics) {
      const lines = parseLrc(hit.syncedLyrics);
      if (lines.length) return { lines, synced: true, source: 'LRCLIB' };
    }
    if (hit?.plainLyrics) return { lines: hit.plainLyrics.split(/\r?\n/).map((text) => ({ t: 0, text: text.trim() })), synced: false, source: 'LRCLIB' };
    return null;
  };

  // ── Disk cache (IndexedDB): videoId → { r: result | null, at: time } ──
  // Found lyrics are kept 60 days, "nothing found" 3 days (they may show up later). At most 400 songs.
  const DAY = 864e5;
  const KEEP_FOUND = 60 * DAY;
  const KEEP_MISS = 3 * DAY;
  const MAX = 400;
  let dbp = null;
  const db = () => (dbp ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open('takaro-cache', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('lyrics');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  }));
  const store = async (mode) => (await db())?.transaction('lyrics', mode).objectStore('lyrics');
  const asPromise = (req) => new Promise((resolve) => { req.onsuccess = () => resolve(req.result); req.onerror = () => resolve(undefined); });
  const disk = {
    async get(id) {
      try {
        const e = await asPromise((await store('readonly')).get(id));
        if (!e) return undefined;
        if (Date.now() - e.at > (e.r ? KEEP_FOUND : KEEP_MISS)) return undefined;
        return e.r;
      } catch { return undefined; }
    },
    async set(id, r) {
      try { (await store('readwrite')).put({ r, at: Date.now() }, id); } catch {}
    },
    // Oldest entries out once there are too many (checked once per session).
    async prune() {
      try {
        const os = await store('readwrite');
        const n = await asPromise(os.count());
        if (!(n > MAX)) return;
        const all = [];
        await new Promise((resolve) => {
          const cur = os.openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (!c) return resolve();
            all.push([c.key, c.value.at]);
            c.continue();
          };
          cur.onerror = () => resolve();
        });
        const os2 = await store('readwrite');
        all.sort((a, b) => a[1] - b[1]).slice(0, all.length - MAX).forEach(([k]) => os2.delete(k));
      } catch {}
    },
  };

  // "Artist - Song (Official Video)" → cleaner search terms.
  const cleanTitle = (s) => s.replace(/\s*[([][^)\]]*(official|video|audio|lyric|mv|visualizer|remaster)[^)\]]*[)\]]/gi, '').trim();

  T.register({
    id: 'lyrics',
    defaults: { enabled: true, autoOpen: false },
    options: [{ key: 'autoOpen', type: 'checkbox', live: true }],

    onPlayer(api, cfg) {
      T.css(CSS);
      const cache = new Map(); // videoId → result | null (this session; the disk cache is behind it)
      const pending = new Map(); // videoId → Promise<result | null> (a lookup in flight)
      setTimeout(() => disk.prune(), 20000);

      // Memory → disk → the providers. Shared by the current song and the look-ahead.
      const lookup = (info) => {
        const id = info.videoId;
        if (cache.has(id)) return Promise.resolve(cache.get(id));
        if (pending.has(id)) return pending.get(id);
        const job = (async () => {
          const saved = await disk.get(id);
          if (saved !== undefined) return saved;
          let result = null;
          let failed = false;
          try {
            result = (await betterLyrics(info)) || (await lrclib(info));
          } catch { failed = true; }
          if (!failed) disk.set(id, result);
          return result;
        })().then((result) => {
          cache.set(id, result);
          pending.delete(id);
          return result;
        });
        pending.set(id, job);
        return job;
      };
      let current = { id: null, result: null };
      let host = null;
      let lineEls = [];
      let activeIndex = -1;
      let firstCentered = false;
      let userScrolledAt = 0;

      const trackInfo = () => {
        const md = navigator.mediaSession?.metadata;
        const data = api.getVideoData?.() || {};
        const title = cleanTitle(md?.title || data.title || '');
        const artist = (md?.artist || data.author || '').replace(/\s*-\s*Topic$/i, '').split(/\s*[,&]\s*/)[0];
        return { videoId: data.video_id, title, artist, album: md?.album || '', duration: api.getDuration?.() || 0 };
      };

      const findBody = () =>
        T.$('ytmusic-player-page ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]') ||
        T.$('ytmusic-player-page #tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]');
      const lyricsHeader = () => document.querySelectorAll('ytmusic-player-page #tabsContent > .tab-header')[1] || null;

      const render = () => {
        const body = findBody();
        const result = current.result;
        document.querySelectorAll('.tk-lyrics-on').forEach((el) => el !== body && el.classList.remove('tk-lyrics-on'));
        if (!body || !result) {
          body?.classList.remove('tk-lyrics-on');
          host?.remove();
          host = null;
          return;
        }
        if (host && host.parentElement === body && host.dataset.id === current.id) return;
        host?.remove();
        host = T.h('div', { id: 'tk-lyrics', class: result.synced ? 'synced' : 'plain' });
        host.dataset.id = current.id;
        lineEls = result.lines.map((l) =>
          l.text
            ? T.h('div', { class: 'tk-ly-line', onclick: () => result.synced && api.seekTo(l.t, true) }, T.h('span', null, l.text))
            : T.h('div', { class: 'tk-ly-gap' }));
        host.append(...lineEls, T.h('div', { class: 'tk-ly-source' },
          `${result.source} · ${T.t(result.synced ? 'plugins.lyrics.synced' : 'plugins.lyrics.plain')}`));
        host.addEventListener('wheel', () => (userScrolledAt = Date.now()), { passive: true });
        body.append(host);
        body.classList.add('tk-lyrics-on');
        activeIndex = -1;
        firstCentered = false;
        tick();
      };

      const tick = () => {
        const result = current.result;
        if (!host || !result?.synced) return;
        const t = (api.getCurrentTime?.() || 0) + 0.15;
        let i = -1;
        for (let k = 0; k < result.lines.length; k++) {
          if (result.lines[k].t <= t) i = k;
          else break;
        }
        // Before the first line is sung, it already waits in the middle (not at the top) — once the
        // lyrics are on screen (they may load while the tab is closed).
        if (i < 0 && !firstCentered && host.offsetParent) {
          firstCentered = true;
          lineEls.find((el) => el.classList.contains('tk-ly-line'))?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
        if (i === activeIndex) {
          if (!running) fill(); // the player page was reopened, or playback resumed
          return;
        }
        lineEls.forEach((el, k) => {
          el.classList.toggle('active', k === i);
          el.classList.toggle('past', k < i);
          el.classList.toggle('near', Math.abs(k - i) === 1);
          if (k !== i) el.style.removeProperty('--p');
        });
        activeIndex = i;
        if (i >= 0 && Date.now() - userScrolledAt > 4000) lineEls[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
        fill();
      };

      // The line being sung fills up from left to right (Now playing style), smoothly while playing:
      // how far into the line we are, up to the next line (or 6 s for the last one).
      let filling = 0;
      let running = false;
      const fill = () => {
        cancelAnimationFrame(filling);
        running = false;
        const result = current.result;
        if (!host?.isConnected || !result?.synced || activeIndex < 0 || !document.documentElement.classList.contains('tk-np')) return;
        if (!T.$('ytmusic-app-layout')?.hasAttribute('player-page-open')) return; // not on screen
        const el = lineEls[activeIndex];
        const line = result.lines[activeIndex];
        const next = result.lines.slice(activeIndex + 1).find((l) => l.text);
        const span = Math.max(0.5, Math.min((next?.t ?? line.t + 6) - line.t, 12));
        const t = (api.getCurrentTime?.() || 0) + 0.15;
        el.style.setProperty('--p', `${Math.max(0, Math.min(100, ((t - line.t) / span) * 100)).toFixed(1)}%`);
        const video = T.$('#movie_player video');
        if (video && !video.paused && !document.hidden) {
          running = true;
          filling = requestAnimationFrame(fill);
        }
      };
      document.addEventListener('play', () => fill(), true);

      const show = (result) => {
        current.result = result;
        // YTM disables its Lyrics tab when it has none; ours make it usable.
        const header = lyricsHeader();
        if (result && header) {
          header.removeAttribute('disabled');
          header.setAttribute('aria-disabled', 'false');
          if (cfg.autoOpen && T.$('ytmusic-app-layout')?.hasAttribute('player-page-open')) header.click();
        }
        render();
        announce();
      };
      const load = async () => {
        const info = trackInfo();
        if (!info.videoId || !info.title || info.videoId === current.id) return;
        current = { id: info.videoId, result: cache.get(info.videoId) ?? null };
        if (cache.has(info.videoId)) show(current.result);
        else {
          render();
          const result = await lookup(info);
          if (current.id === info.videoId) show(result);
        }
        setTimeout(prefetch, 4000);
      };

      // The next song in the queue, looked up ahead of time (with the queue's own title / artist / length).
      const prefetch = () => {
        const items = [...document.querySelectorAll('ytmusic-player-page #queue ytmusic-player-queue-item')].filter((e) => e.offsetParent);
        const i = items.findIndex((e) => e.hasAttribute('selected'));
        const d = i >= 0 ? items[i + 1]?.data : null;
        const title = cleanTitle(d?.title?.runs?.map((r) => r.text).join('') || '');
        const artist = (d?.shortBylineText?.runs?.map((r) => r.text).join('') || '').replace(/\s*-\s*Topic$/i, '').split(/\s*[,&•]\s*/)[0];
        if (!d?.videoId || !title || !artist || cache.has(d.videoId) || pending.has(d.videoId)) return;
        const [m, sec] = (d.lengthText?.runs?.[0]?.text || '').split(':').map(Number);
        lookup({ videoId: d.videoId, title, artist, album: '', duration: Number.isFinite(sec) ? m * 60 + sec : 0 });
      };
      // Tells the Now playing style whether this song has lyrics (it shows them or the queue).
      const announce = () => document.dispatchEvent(new CustomEvent('takaro:lyrics', { detail: { found: !!current.result } }));

      // Metadata settles a moment after the track changes.
      document.addEventListener('takaro:dataloaded', () => [300, 1500].forEach((ms) => setTimeout(load, ms)));
      document.addEventListener('timeupdate', tick, true);
      let queued = false;
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          if (findBody() !== host?.parentElement) render();
        });
      }).observe(T.$('ytmusic-player-page') || document.body, { childList: true, subtree: true });
      setTimeout(load, 500);
    },
  });
})();
