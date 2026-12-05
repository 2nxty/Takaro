// Takaro core: registro de plugins, configurações, helpers de DOM e eventos do player.
// Roda em document-start dentro de music.youtube.com. Os plugins em inject/plugins/
// foram portados do pear-desktop (MIT, (c) th-ch) — ver THIRD_PARTY_NOTICES.md.
(() => {
  if (window.top !== window || location.hostname !== 'music.youtube.com') return;
  if (window.Takaro) return;

  const STORAGE_KEY = 'takaro:settings';
  const T = (window.Takaro = { plugins: [], version: window.__TAKARO_VERSION__ || '0.0.0' });
  /** 'windows' | 'macos' | 'linux' (set by the app). Browser extensions and self-updates are Windows-only. */
  T.platform = window.__TAKARO_PLATFORM__ || 'windows';
  T.isWindows = T.platform === 'windows';
  // <html data-tk-platform="…"> for platform-specific CSS (the root may not exist yet at document-start).
  {
    const mark = () => document.documentElement?.setAttribute('data-tk-platform', T.platform);
    mark();
    document.addEventListener('readystatechange', mark, { once: true });
  }

  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {}

  // ── Config ───────────────────────────────────────────────
  T.save = (id, patch) => {
    const p = T.plugins.find((x) => x.id === id);
    if (p) Object.assign(p.config, patch);
    stored[id] = { ...(stored[id] || {}), ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {}
    // Plugins with a live() hook apply their settings (on/off included) right away, no reload.
    if (p?.live && liveReady) safe(p, 'live', () => p.live(p.config));
  };
  let liveReady = false;

  // ── i18n ─────────────────────────────────────────────────
  // Traduções em src-tauri/src/i18n/*.json (embutidas no build). Idioma: o escolhido no
  // painel, ou "auto" = idioma da interface do YouTube Music → do sistema → en.
  T.locales = window.__TAKARO_LOCALES__ || {};
  T.FALLBACK_LANG = 'en';
  T.getLanguagePref = () => stored.__takaro?.language || 'auto';
  T.closeToTray = () => stored.__takaro?.closeToTray ?? true; // default: X hides to the tray
  T.zoom = () => Math.min(1.2, Math.max(0.8, Number(stored.__takaro?.zoom) || 1)); // page scaling
  /** Song notification while minimized / in the tray (on by default). */
  T.songToast = () => stored.__takaro?.songToast !== false;
  /** External control (apps and scripts on this computer, e.g. Takaro for Stream): the local API. Off by default. */
  T.CONTROL_PORT = 13091;
  T.controlEnabled = () => !!stored.__takaro?.control;
  // The port is still saved as `overlayPort` (from when the API shared the OBS overlay's server).
  T.controlPort = () => Number(stored.__takaro?.overlayPort) || T.CONTROL_PORT;
  /** As passed to the `set_control` command. */
  T.controlArgs = (enabled = T.controlEnabled()) => ({ enabled, port: T.controlPort() });
  let langCache = null;
  T.lang = () => {
    if (langCache) return langCache;
    const codes = Object.keys(T.locales);
    const pref = T.getLanguagePref();
    const pageLang = document.documentElement?.lang;
    const wanted = pref !== 'auto' ? [pref] : [pageLang, ...(navigator.languages || [navigator.language])];
    let found = T.FALLBACK_LANG;
    for (const w of wanted.filter(Boolean)) {
      const lw = w.toLowerCase();
      const hit = codes.find((c) => c.toLowerCase() === lw) || codes.find((c) => c.split('-')[0].toLowerCase() === lw.split('-')[0]);
      if (hit) {
        found = hit;
        break;
      }
    }
    // Só fixa o resultado quando a página já informou o idioma dela.
    if (pref !== 'auto' || pageLang) langCache = found;
    return found;
  };
  const lookup = (dict, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), dict);
  T.t = (key, vars) => {
    let s = lookup(T.locales[T.lang()], key) ?? lookup(T.locales[T.FALLBACK_LANG], key) ?? key;
    if (vars && typeof s === 'string') s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    return s;
  };

  // ── Reload without YTM's "Reload site? Changes may not be saved" prompt ──
  // Registered at document-start, so it runs before YTM's own beforeunload handlers.
  let forceReload = false;
  window.addEventListener('beforeunload', (e) => forceReload && e.stopImmediatePropagation(), true);
  T.reload = () => {
    document.dispatchEvent(new Event('takaro:beforereload')); // e.g. save the playback position
    forceReload = true;
    location.reload();
  };
  // Full-page navigation without YTM's "Leave site?" prompt (shown while something plays).
  T.replace = (url) => {
    document.dispatchEvent(new Event('takaro:beforereload'));
    forceReload = true;
    location.replace(url);
  };

  // Settings that only apply after a reload (plugins + language), as a stable string: the panel
  // shows "Reload" only while this differs from what the page was loaded with.
  const stable = (v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
      : JSON.stringify(v ?? null);
  // Effective config (defaults + saved), so turning something on and back off counts as unchanged.
  // Only what needs a reload counts: not plugins with a live() hook, nor options marked `live`.
  T.effectiveConfig = (p) => {
    if (p.live) return '';
    const all = { ...p.defaults, ...(stored[p.id] || {}) };
    const cfg = { enabled: all.enabled }; // internal state (saved volume, last choice...) never counts
    for (const o of p.options || []) if (!o.live) cfg[o.key] = all[o.key];
    return stable(cfg);
  };
  const loadedLanguage = stored.__takaro?.language || 'auto';
  T.settingsChanged = () =>
    (stored.__takaro?.language || 'auto') !== loadedLanguage || T.plugins.some((p) => T.effectiveConfig(p) !== p.loadedConfig);

  // ── IPC ──────────────────────────────────────────────────
  T.invoke = (cmd, args) =>
    window.__TAURI_INTERNALS__ ? window.__TAURI_INTERNALS__.invoke(cmd, args) : Promise.reject(new Error('Tauri IPC unavailable'));

  // ── DOM helpers (sem innerHTML: a página exige Trusted Types) ──
  const SVG_NS = 'http://www.w3.org/2000/svg';
  T.h = (tag, props, ...children) => {
    const isSvg = tag.startsWith('svg:');
    const el = isSvg ? document.createElementNS(SVG_NS, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (!isSvg && (k === 'checked' || k === 'value' || k === 'selected' || k === 'disabled')) el[k] = v;
      else el.setAttribute(k === 'className' ? 'class' : k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  };
  T.icon = (d, size = 24) =>
    T.h('svg:svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'currentColor', style: 'pointer-events:none;display:block' },
      T.h('svg:path', { d }));

  // At document-start the <html> element may not exist yet: wait for it instead of throwing.
  const whenRoot = (fn) => {
    if (document.documentElement) return fn();
    const obs = new MutationObserver(() => {
      if (document.documentElement) {
        obs.disconnect();
        fn();
      }
    });
    obs.observe(document, { childList: true });
  };
  T.css = (text) => {
    const style = T.h('style', null, text);
    whenRoot(() => (document.head || document.documentElement).append(style));
    return style;
  };

  T.$ = (sel) => document.querySelector(sel);

  // One shared observer for every pending waitFor, and the queries are batched (at most one pass
  // every 50 ms) instead of running on each of the thousands of DOM mutations YTM makes.
  const waiters = new Set();
  let observer = null;
  let scheduled = false;
  const checkWaiters = () => {
    scheduled = false;
    for (const w of waiters) {
      const el = w.root.querySelector(w.selector);
      if (el) {
        waiters.delete(w);
        w.resolve(el);
      }
    }
    if (!waiters.size && observer) {
      observer.disconnect();
      observer = null;
    }
  };
  T.waitFor = (selector, root = document) =>
    new Promise((resolve) => {
      const found = document.documentElement && root.querySelector(selector);
      if (found) return resolve(found);
      waiters.add({ selector, root, resolve });
      if (observer) return;
      observer = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        setTimeout(checkWaiters, 50);
      });
      whenRoot(() => observer?.observe(document.documentElement, { childList: true, subtree: true }));
    });

  T.debounce = (fn, ms) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };

  // ── Registro de plugins ──────────────────────────────────
  // { id, name, description, defaults:{enabled,...}, options:[...],
  //   early(cfg), start(cfg), onPlayer(api, cfg) }
  T.register = (plugin) => {
    plugin.config = { ...plugin.defaults, ...(stored[plugin.id] || {}) };
    if (plugin.core) plugin.config.enabled = true; // built-in feature: always on, not listed in Plugins
    plugin.loadedConfig = T.effectiveConfig(plugin);
    T.plugins.push(plugin);
    if (plugin.config.enabled && plugin.early) safe(plugin, 'early', () => plugin.early(plugin.config));
  };

  const safe = (plugin, phase, fn) => {
    try {
      const r = fn();
      if (r && r.catch) r.catch((e) => console.error(`[takaro:${plugin.id}] ${phase}`, e));
    } catch (e) {
      console.error(`[takaro:${plugin.id}] ${phase}`, e);
    }
  };

  const enabled = () => T.plugins.filter((p) => p.config.enabled);

  async function boot() {
    for (const p of enabled()) if (p.start) safe(p, 'start', () => p.start(p.config));
    liveReady = true;
    for (const p of T.plugins) if (p.live) safe(p, 'live', () => p.live(p.config));

    const api = await T.waitFor('#movie_player');
    while (typeof api.getPlayerState !== 'function' || !T.$('video')) {
      await new Promise((r) => setTimeout(r, 100));
    }
    T.api = api;

    // Playback shortcuts (tray menu, taskbar buttons, the external control API). The player bar
    // buttons keep YTM's queue logic intact.
    const press = (sel) => T.$(`ytmusic-player-bar ${sel}`)?.click();
    T.control = {
      toggle: () => press('#play-pause-button'),
      next: () => press('.next-button'),
      previous: () => press('.previous-button'),
      /** Seconds into the song. */
      seek: (s) => {
        const t = Number(s);
        if (Number.isFinite(t)) api.seekTo?.(Math.max(0, t), true);
      },
      shuffle: () => press('.shuffle'), // toggles (state: playerState().shuffle)
      repeat: () => press('.repeat'), // NONE → ALL → ONE → NONE
      /** 0–100. Through the precise-volume plugin when it's on (it remembers the level). */
      volume: (v) => {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) return;
        const level = Math.max(0, Math.min(100, n));
        if (level > 0 && api.isMuted?.()) api.unMute?.();
        (T.setVolume || api.setVolume)?.(level);
      },
    };
    /** Actions the local control API accepts (overlay.rs keeps the same list). */
    T.CONTROL_ACTIONS = ['toggle', 'next', 'previous', 'seek', 'shuffle', 'repeat', 'volume'];
    T.control.run = ({ action, value } = {}) => {
      if (T.CONTROL_ACTIONS.includes(action)) T.control[action](value);
    };
    /** What the player's toggles show, for the control API: { shuffle, repeat, volume, muted }. */
    T.playerState = () => ({
      shuffle: !!T.$('ytmusic-player-bar')?.hasAttribute('shuffle-on'),
      repeat: T.$('ytmusic-player-bar')?.getAttribute('repeat-mode') || 'NONE', // NONE | ALL | ONE
      volume: api.getVolume?.() ?? null,
      muted: !!api.isMuted?.(),
    });

    // ── The control API's queue and search (asked by overlay.rs through T.bridge) ──
    // Everything goes through YouTube Music's own page (the user's session): its search, its queue
    // ("Add to queue" / "Play next", the same calls YTM's menu makes), so a request never cuts the
    // playlist that's playing.
    {
      const ID = /^[A-Za-z0-9_-]{11}$/;
      const text = (t) => (t?.runs || []).map((r) => r.text).join('') || t?.simpleText || '';
      const secs = (s) => (s || '').split(':').reduce((a, n) => a * 60 + (Number(n) || 0), 0);
      const bigThumb = (thumbs) => {
        const url = (thumbs || []).reduce((a, b) => ((b.width || 0) >= (a?.width || 0) ? b : a), null)?.url || '';
        return url.replace(/=w\d+-h\d+/, '=w544-h544');
      };
      const net = () => {
        const nm = T.$('ytmusic-app')?.networkManager;
        if (!nm?.fetch) throw new Error('player not ready');
        return nm;
      };
      const queueEl = () => document.querySelector('#queue');
      const store = () => queueEl()?.queue?.store?.store;
      // A queue item: { playlistPanelVideoRenderer } or a wrapper (video + song version); the
      // primary one is what plays.
      const video = (item) => item?.playlistPanelVideoRenderer ||
        item?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer || null;
      const fromVideo = (v) => v && {
        videoId: v.videoId,
        title: text(v.title),
        artist: text(v.shortBylineText) || text(v.longBylineText).split(' • ')[0],
        album: (v.longBylineText?.runs || []).find((r) => r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
          ?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_ALBUM')?.text || '',
        duration: secs(text(v.lengthText)),
        thumbnail: bigThumb(v.thumbnail?.thumbnails),
      };
      // YTM's own queue entries for these songs (also what "track" reads).
      const queueItems = async (videoId) => {
        // YTM rejects an id that doesn't exist (an error object, not an Error).
        const r = await net().fetch('/music/get_queue', { videoIds: [videoId] }).catch(() => null);
        return (r?.queueDatas || []).map((d) => d.content).filter((c) => video(c)?.videoId);
      };
      const add = async (videoId, next) => {
        const items = await queueItems(videoId);
        if (!items.length) throw new Error('video not found');
        const s = store()?.getState()?.queue;
        if (!s) throw new Error('player not ready');
        const playing = s.items.length > 0;
        const index = next && playing ? Math.max(0, s.selectedItemIndex) + 1 : s.items.length;
        queueEl().dispatch({ type: 'ADD_ITEMS', payload: { nextQueueItemId: s.nextQueueItemId, index, items, shuffleEnabled: false, shouldAssignIds: true } });
        return { index, ...fromVideo(video(items[0])) };
      };
      const ops = {
        async search({ q, limit }) {
          const query = String(q || '').trim().slice(0, 200);
          if (!query) throw new Error('missing q');
          const max = Math.max(1, Math.min(20, Number(limit) || 5));
          // params: the "Songs" filter.
          const r = await net().fetch('/search', { query, params: 'EgWKAQIIAWoMEA4QChADEAQQCRAF' });
          const sections = r?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
          const rows = sections.flatMap((s) => s.musicShelfRenderer?.contents || []);
          const out = [];
          for (const row of rows) {
            const it = row.musicResponsiveListItemRenderer;
            const col = (i) => it?.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
            const videoId = it?.playlistItemData?.videoId || col(0)[0]?.navigationEndpoint?.watchEndpoint?.videoId;
            if (!ID.test(videoId || '')) continue;
            const info = col(1);
            const pageOf = (r) => r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
            const parts = info.map((r) => r.text).join('').split(' • ');
            out.push({
              videoId,
              title: col(0).map((r) => r.text).join(''),
              artist: info.filter((r) => pageOf(r) === 'MUSIC_PAGE_TYPE_ARTIST').map((r) => r.text).join(', ') || parts[0] || '',
              album: info.find((r) => pageOf(r) === 'MUSIC_PAGE_TYPE_ALBUM')?.text || '',
              duration: secs(parts.find((p) => /^\d+(:\d+)+$/.test(p.trim()))?.trim()),
              thumbnail: bigThumb(it.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails),
            });
            if (out.length >= max) break;
          }
          return out;
        },
        async track({ v }) {
          if (!ID.test(v || '')) throw new Error('bad videoId');
          const items = await queueItems(v);
          if (!items.length) throw new Error('video not found');
          return fromVideo(video(items[0]));
        },
        async queue() {
          const s = store()?.getState()?.queue;
          if (!s) throw new Error('player not ready');
          return { items: s.items.map((i) => fromVideo(video(i))).filter(Boolean), current: s.selectedItemIndex ?? -1 };
        },
        enqueue: ({ videoId }) => add(videoId, false),
        playNext: ({ videoId }) => add(videoId, true),
        // The next time this song comes up after the one playing (a request taken back).
        async remove({ videoId }) {
          if (!ID.test(videoId || '')) throw new Error('bad videoId');
          const s = store()?.getState()?.queue;
          if (!s) throw new Error('player not ready');
          const ids = (item) => [video(item)?.videoId,
            item?.playlistPanelVideoWrapperRenderer?.counterpart?.[0]?.counterpartRenderer?.playlistPanelVideoRenderer?.videoId];
          const from = Math.max(0, s.selectedItemIndex) + 1;
          const index = s.items.findIndex((item, i) => i >= from && ids(item).includes(videoId));
          if (index < 0) throw new Error('not in queue');
          const track = fromVideo(video(s.items[index]));
          store().dispatch({ type: 'REMOVE_ITEM', payload: index });
          return { index, ...track };
        },
        async play({ videoId }) {
          const r = await add(videoId, true);
          if (store()?.getState()?.queue?.items?.length > 1) T.control.next();
          return r;
        },
      };
      /** From overlay.rs: runs one op and sends the answer back (control_reply). */
      T.bridge = async (id, op, args) => {
        let reply;
        try {
          if (!Object.hasOwn(ops, op)) throw new Error('unknown op');
          reply = { ok: true, data: await ops[op](args || {}) };
        } catch (e) {
          reply = { ok: false, error: String(e?.message || e) };
        }
        T.invoke('control_reply', { id, reply }).catch(() => {});
      };
    }

    // "⋮" menu hooks: plugins add their own rows, to the player bar's menu only (onPlayerMenu) or to
    // every song's menu (onTrackMenu: song rows, search results, the queue, the player bar). One
    // batched observer for all of them; rows are rebuilt every time a menu opens, so a menu YTM
    // recycled never keeps a dead row.
    const menuHandlers = [];
    // The player bar's own menu: opened from its ⋮ button, or by right-clicking the bar.
    const menuSink = (menu) => menu?.parentElement?.ytEventForwardingBehavior?.forwarder_?.eventSink;
    const isPlayerMenu = (menu) => !!menuSink(menu)?.matches?.('ytmusic-menu-renderer.ytmusic-player-bar, ytmusic-player-bar');
    const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
    const runsText = (runs) => (runs || []).map((r) => r.text).join('');
    const bestThumb = (list) => [...(list || [])].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
    const ARTIST_PAGES = ['MUSIC_PAGE_TYPE_ARTIST', 'MUSIC_PAGE_TYPE_USER_CHANNEL'];
    const artistOf = (runs) => {
      const artists = (runs || []).filter((r) =>
        ARTIST_PAGES.includes(r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType));
      return artists.length ? artists.map((r) => r.text).join(', ') : runsText(runs).split(' • ')[0] || '';
    };
    /** The song now in the player: { videoId, title, artist, album, thumbnail }. */
    T.nowPlaying = () => {
      const d = api.getVideoData?.() || {};
      const md = navigator.mediaSession?.metadata;
      const same = md?.title && (!d.title || md.title === d.title);
      const arts = [...(md?.artwork || [])].sort((a, b) => (parseInt(b.sizes) || 0) - (parseInt(a.sizes) || 0));
      return {
        videoId: d.video_id || '',
        title: (same ? md.title : d.title) || '',
        artist: (same ? md.artist : d.author) || '',
        album: same ? md.album || '' : '',
        thumbnail: (same && arts[0]?.src) || '',
      };
    };
    /** The song an open ⋮ menu is about, or null (albums, playlists, artists…):
     *  { videoId, title, artist, thumbnail, player } — `player`: it's the player bar's menu. */
    T.menuTrack = (menu) => {
      if (!menu) return null;
      const sink = menuSink(menu);
      const row = sink?.closest?.('ytmusic-player-bar, ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer, ytmusic-player-queue-item');
      const player = !!row?.matches('ytmusic-player-bar');
      let videoId = '';
      for (const el of menu.querySelectorAll('#navigation-endpoint')) {
        videoId = el?.data?.addToPlaylistEndpoint?.videoId || el?.data?.watchEndpoint?.videoId || '';
        if (videoId) break;
      }
      // Signed out, the links carry no song: "Play next" / "Add to queue" still do.
      if (!videoId) {
        for (const item of menu.children) {
          videoId = item.data?.serviceEndpoint?.queueAddEndpoint?.queueTarget?.videoId || '';
          if (videoId) break;
        }
      }
      if (!videoId && player) videoId = T.nowPlaying().videoId;
      if (!VIDEO_ID.test(videoId)) return null;
      const d = row?.data || {};
      let title = '';
      let artist = '';
      let thumbnail = '';
      const now = T.nowPlaying();
      if (now.videoId === videoId) ({ title, artist, thumbnail } = now);
      if (!title && d.flexColumns) {
        const col = (i) => d.flexColumns[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
        title = runsText(col(0));
        artist = artistOf(col(1));
        thumbnail = bestThumb(d.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
      } else if (!title && d.title) {
        title = runsText(d.title.runs);
        artist = artistOf(d.shortBylineText?.runs || d.subtitle?.runs);
        thumbnail = bestThumb(d.thumbnail?.thumbnails || d.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails);
      }
      if (!title) title = row?.querySelector?.('.title')?.textContent?.trim() || videoId;
      if (!/^https:\/\//.test(thumbnail)) thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      return { videoId, title, artist, thumbnail, player };
    };
    const syncMenu = () => {
      const menu = T.$('ytmusic-menu-popup-renderer tp-yt-paper-listbox');
      const track = menu ? T.menuTrack(menu) : null;
      let added = false;
      for (const h of menuHandlers) {
        const ok = !!track && (h.anyTrack || track.player);
        for (const old of document.querySelectorAll(`.${h.cls}`)) if (!ok || old.parentElement !== menu) old.remove();
        if (ok && !menu.querySelector(`:scope > .${h.cls}`)) {
          const row = h.build(track);
          if (!row) continue; // the plugin has nothing for this menu now
          added = true;
          row.classList.add(h.cls);
          const after = h.position.startsWith('after:') && menu.querySelector(`:scope > .${h.position.slice(6)}`);
          if (after) after.after(row);
          else h.position === 'end' ? menu.append(row) : menu.prepend(row);
        }
      }
      // YTM placed the menu for its own rows only: place it again with ours, or it no longer fits
      // (scrollbar, or cut off by the window). Once per opening. (refit() only for the player bar's
      // menu: a menu opened by right-click has no anchor and would jump to the corner of the window.)
      const dropdown = menu?.closest('tp-yt-iron-dropdown');
      if (!dropdown) return;
      if (!dropdown.opened) {
        dropdown.tkFitted = false;
        return;
      }
      const ours = menuHandlers.some((h) => menu.querySelector(`:scope > .${h.cls}`));
      if (!ours || (dropdown.tkFitted && !added)) return;
      dropdown.tkFitted = true;
      if (track?.player) dropdown.refit?.();
      else requestAnimationFrame(() => T.fitMenu?.(dropdown));
    };
    let menuQueued = false;
    new MutationObserver(() => {
      if (menuQueued || !menuHandlers.length) return;
      menuQueued = true;
      requestAnimationFrame(() => {
        menuQueued = false;
        syncMenu();
      });
    }).observe(T.$('ytmusic-app') || document.body, { childList: true, subtree: true });
    // A recycled menu can open again without any DOM change: check it on every opening too.
    document.addEventListener('iron-overlay-opened', () => menuHandlers.length && requestAnimationFrame(syncMenu), true);
    /** Adds a row to the player bar's ⋮ menu. build(track) must return a new element each time.
     *  position: 'start' | 'end' | 'after:<class of another Takaro row>'. */
    T.onPlayerMenu = (cls, build, position = 'start') => menuHandlers.push({ cls, build, position, anyTrack: false });
    /** Adds a row to every song's ⋮ menu (rows, search results, queue, player bar). build(track)
     *  gets { videoId, title, artist, thumbnail, player } and returns a new element, or null to skip. */
    T.onTrackMenu = (cls, build, position = 'start') => menuHandlers.push({ cls, build, position, anyTrack: true });

    // Reemite os eventos do player como eventos do documento.
    api.addEventListener('videodatachange', (name, data) => {
      document.dispatchEvent(new CustomEvent('takaro:videodatachange', { detail: { name, data } }));
      if (name === 'dataloaded') {
        document.dispatchEvent(new CustomEvent('takaro:dataloaded', { detail: api.getPlayerResponse?.() }));
      }
    });

    for (const p of enabled()) if (p.onPlayer) safe(p, 'onPlayer', () => p.onPlayer(api, p.config));

    // Se uma faixa já estava carregada antes dos listeners existirem.
    if (api.getPlayerResponse?.()?.videoDetails?.videoId) {
      document.dispatchEvent(new CustomEvent('takaro:dataloaded', { detail: api.getPlayerResponse() }));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else setTimeout(boot, 0);
})();
