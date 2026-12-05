// Now playing — Takaro's look for the player page (the default style):
//   · the cover on the left with the song and artist under it;
//   · the lyrics fill the right side when there are any (the synced lyrics plugin draws them big,
//     the line being sung lit up, the others dimmed and blurred), otherwise the queue;
//   · "Lyrics" / "Up next" buttons instead of YouTube Music's four tabs (comments and related
//     are in the ⋯ menu). The buttons just click YTM's own tabs, which stay there, hidden;
//   · a button that hides the right side, leaving only the cover in the middle;
//   · a compact "Up next" list;
//   · an immersive mode: fullscreen, without the title bar and the side menu.
(() => {
  const T = window.Takaro;
  if (!T) return;

  const ICONS = {
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    expand: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
    collapse: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
    panel: 'M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16h-7V5h7v14z',
  };

  const CSS = `
    /* ── Left: the cover, with the song and artist under it ── */
    html.tk-np ytmusic-player-page #main-panel { justify-content: center !important; }
    html.tk-np body.video-toggle-cover ytmusic-player-page ytmusic-player#player {
      width: min(100cqw, calc(100cqh - 92px)) !important; height: min(100cqw, calc(100cqh - 92px)) !important; margin: 0 !important; }
    html.tk-np body:not(.video-toggle-cover) ytmusic-player-page ytmusic-player#player { max-height: calc(100% - 92px) !important; }
    #tk-np-info { display: none; }
    html.tk-np #tk-np-info { display: block; flex: none; width: 100%; max-width: min(100cqw, calc(100cqh - 92px)); margin-top: 18px;
      text-align: center; font-family: 'YouTube Sans', Roboto, sans-serif; }
    #tk-np-info .np-title { font-size: 22px; font-weight: 700; color: #fff; line-height: 1.25;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #tk-np-info .np-artist { margin-top: 4px; font-size: 15px; color: rgba(255,255,255,.7);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    /* ── Right: wider, YouTube Music's tabs hidden (our buttons click them) ── */
    /* Lined up with the left side: from the cover's top to the artist line's bottom (measured, see align()). */
    html.tk-np ytmusic-player-page #side-panel { width: clamp(400px, 46%, 780px) !important; max-width: none !important;
      align-self: flex-start; box-sizing: border-box; padding-top: 0 !important;
      margin-top: var(--tk-np-top, 44px) !important; height: var(--tk-np-h, calc(100% - 44px)) !important; }
    html.tk-np ytmusic-player-page tp-yt-paper-tabs.tab-header-container { display: none !important; }
    /* The buttons float over the top-right corner, so they stay put when the side panel is hidden. */
    html.tk-np ytmusic-player-page .content { position: relative; }
    #tk-np-bar { display: none; }
    html.tk-np #tk-np-bar { display: flex; position: absolute; z-index: 5; top: var(--tk-np-bar, 32px); right: 56px;
      justify-content: flex-end; align-items: center; gap: 8px; }

    /* ── Panel hidden: only the cover, in the middle ── */
    html.tk-np.tk-np-solo ytmusic-player-page #side-panel { display: none !important; }
    html.tk-np.tk-np-solo ytmusic-player-page #main-panel { flex: 1 1 auto !important; max-width: none !important; margin: 0 !important;
      /* on the same vertical line as the play button, not the middle of the page beside the nav rail */
      transform: translateX(var(--tk-np-shift, 0px)); }

    /* ── Up next, compact ── */
    /* Standard scrollbar properties would switch the ::-webkit-scrollbar rules off (YTM sets them). */
    html.tk-np ytmusic-player-page #tab-renderer { scrollbar-width: auto !important; scrollbar-color: auto !important; }
    html.tk-np ytmusic-player-page #tab-renderer::-webkit-scrollbar { width: 6px; }
    html.tk-np ytmusic-player-page #tab-renderer::-webkit-scrollbar-button { display: none; height: 0; }
    html.tk-np ytmusic-player-page #tab-renderer::-webkit-scrollbar-track { background: transparent; }
    html.tk-np ytmusic-player-page #tab-renderer::-webkit-scrollbar-thumb { background: rgba(255,255,255,.2); border-radius: 3px; }
    html.tk-np ytmusic-player-page #tab-renderer > div { padding-top: 0 !important; }
    html.tk-np ytmusic-player-page ytmusic-queue-header-renderer { align-items: center; padding: 0 6px 0 10px !important; margin: 0 0 6px !important; }
    html.tk-np ytmusic-queue-header-renderer .title { display: none !important; }
    html.tk-np ytmusic-queue-header-renderer .subtitle { font: 700 18px/1.3 'YouTube Sans', Roboto, sans-serif !important; color: #fff !important;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    html.tk-np ytmusic-queue-header-renderer #buttons ytmusic-chip-cloud-chip-renderer { --ytmusic-chip-height: 30px; transform: scale(.88); transform-origin: right center; }
    html.tk-np ytmusic-player-page ytmusic-tab-renderer > div > .autoplay { margin: 0 0 8px !important; padding: 8px 14px !important;
      border-radius: 12px; background: rgba(255,255,255,.06); }
    html.tk-np ytmusic-player-page ytmusic-tab-renderer .autoplay .title { font-size: 13.5px !important; }
    html.tk-np ytmusic-player-page ytmusic-tab-renderer .autoplay .subtitle { font-size: 12px !important; opacity: .7; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item { height: 58px !important; padding: 0 10px 0 7px !important; border: 0 !important;
      border-radius: 10px; background: transparent !important; transition: background .15s; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item:hover { background: rgba(255,255,255,.07) !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item[selected] { background: rgba(255,255,255,.13) !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .left-items,
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .left-items .thumbnail,
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .left-items img,
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .thumbnail-overlay { width: 44px !important; height: 44px !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .left-items { border-radius: 6px; overflow: hidden; margin-right: 12px !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .left-items img { object-fit: cover; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .song-title { font-size: 14px !important; font-weight: 600 !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .byline { font-size: 12.5px !important; color: rgba(255,255,255,.6) !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue-item .duration { font-size: 12.5px !important; color: rgba(255,255,255,.5) !important; }
    html.tk-np ytmusic-player-page ytmusic-player-queue > .autoplay { margin: 6px 10px 0 !important; font-size: 12px; opacity: .65; }
    /* Steering chips: one row that scrolls sideways, no scrollbar, fading out on the right. */
    html.tk-np ytmusic-player-page #steering-chips { padding: 6px 0 4px !important; }
    html.tk-np ytmusic-player-page #steering-chips #chips { flex-wrap: nowrap !important; overflow-x: auto !important; scrollbar-width: none;
      padding: 0 4px !important;
      -webkit-mask-image: linear-gradient(90deg, transparent, #000 var(--tk-fl, 0px), #000 calc(100% - var(--tk-fr, 0px)), transparent);
      mask-image: linear-gradient(90deg, transparent, #000 var(--tk-fl, 0px), #000 calc(100% - var(--tk-fr, 0px)), transparent); }
    html.tk-np ytmusic-player-page #steering-chips ::-webkit-scrollbar { display: none; height: 0; }
    html.tk-np ytmusic-player-page #steering-chips ytmusic-chip-cloud-chip-renderer { margin: 0 6px 0 0 !important; flex: none; }
    html.tk-np ytmusic-player-page #steering-chips ytmusic-chip-cloud-chip-renderer a { height: 28px !important; padding: 0 12px !important; font-size: 12.5px !important; }
    #tk-np-bar .np-pill { height: 32px; padding: 0 14px; border: 0; border-radius: 16px; cursor: pointer;
      background: rgba(255,255,255,.1); color: #fff; font: 600 13px Roboto, sans-serif; transition: background .15s, color .15s; }
    #tk-np-bar .np-pill:hover { background: rgba(255,255,255,.18); }
    #tk-np-bar .np-pill.on { background: #fff; color: #0b0b0b; }
    #tk-np-bar .np-pill[disabled] { opacity: .4; pointer-events: none; }
    #tk-np-bar .np-icon { width: 32px; padding: 0; display: grid; place-items: center; }
    #tk-np-bar .np-icon svg { fill: currentColor; }
    #tk-np-menu { position: fixed; z-index: 3000; min-width: 180px; padding: 6px; border-radius: 12px;
      background: rgba(28,28,28,.96); box-shadow: 0 10px 30px rgba(0,0,0,.5); font: 500 14px Roboto, sans-serif; }
    #tk-np-menu button { display: block; width: 100%; padding: 9px 12px; border: 0; border-radius: 8px; text-align: left;
      background: transparent; color: #fff; font: inherit; cursor: pointer; }
    #tk-np-menu button:hover { background: rgba(255,255,255,.1); }
    #tk-np-menu button.on { color: #fff; background: rgba(255,255,255,.14); }

    /* ── Lyrics, big: the line being sung lit (filling as it's sung), the others dim and blurred ── */
    /* Room above and below so the first and last lines can sit in the middle of the panel. */
    html.tk-np ytmusic-player-page #tab-renderer > #tk-lyrics { padding: 50vh 4px 50vh !important; }
    html.tk-np #tk-lyrics .tk-ly-line { font-size: 30px; font-weight: 700; line-height: 1.3; padding: 10px 12px; margin: 0;
      color: rgba(255,255,255,.34); filter: blur(1.6px); background: none;
      transition: color .3s, filter .35s, opacity .3s; }
    html.tk-np #tk-lyrics .tk-ly-line.near { filter: blur(.6px); }
    html.tk-np #tk-lyrics .tk-ly-line:hover { filter: none; color: rgba(255,255,255,.7); background: none; }
    html.tk-np #tk-lyrics .tk-ly-line.active, html.tk-np #tk-lyrics .tk-ly-line.active:hover { filter: none; }
    /* The fill runs through the text as one long line, even when it wraps (inline span, sliced background). */
    html.tk-np #tk-lyrics .tk-ly-line.active > span { color: transparent;
      background: linear-gradient(90deg, #fff calc(var(--p, 0%) - 4%), rgba(255,255,255,.5) calc(var(--p, 0%) + 4%));
      -webkit-background-clip: text; background-clip: text; -webkit-box-decoration-break: slice; box-decoration-break: slice; }
    /* No scrollbar over the lyrics, and they fade out at the top and bottom instead of being cut. */
    html.tk-np ytmusic-player-page .tk-lyrics-on { scrollbar-width: none;
      -webkit-mask-image: linear-gradient(transparent, #000 10%, #000 88%, transparent);
      mask-image: linear-gradient(transparent, #000 10%, #000 88%, transparent); }
    html.tk-np ytmusic-player-page .tk-lyrics-on::-webkit-scrollbar { display: none; }
    /* "Up next": the list fades out at the top and bottom while there is more to scroll, instead of a hard cut. */
    html.tk-np ytmusic-player-page #tab-renderer:not(.tk-lyrics-on) {
      -webkit-mask-image: linear-gradient(transparent, #000 var(--tk-ft, 0px), #000 calc(100% - var(--tk-fb, 0px)), transparent);
      mask-image: linear-gradient(transparent, #000 var(--tk-ft, 0px), #000 calc(100% - var(--tk-fb, 0px)), transparent); }
    html.tk-np #tk-lyrics.plain .tk-ly-line { filter: none; font-size: 22px; font-weight: 600; color: rgba(255,255,255,.85); }
    html.tk-np #tk-lyrics .tk-ly-source { margin-top: 32px; }

    /* ── Immersive: fullscreen, no title bar, nav bar or side menu ── */
    html.tk-immersive #takaro-titlebar, html.tk-immersive ytmusic-nav-bar, html.tk-immersive #nav-bar-background,
    html.tk-immersive #guide-wrapper, html.tk-immersive #mini-guide, html.tk-immersive #mini-guide-background,
    html.tk-immersive #takaro-scroll { display: none !important; }
    html.tk-immersive ytmusic-player-page { top: 0 !important; left: 0 !important; width: 100vw !important;
      height: calc(100vh - var(--ytmusic-player-bar-height, 72px)) !important; }
    html.tk-immersive ytmusic-player-page .content { padding-top: 40px !important; }
  `;

  // YTM's tab headers: Up next, Lyrics, (Comments), Related.
  const headers = () => [...document.querySelectorAll('ytmusic-player-page #tabsContent > .tab-header')];
  const isOn = (el) => !!el && (el.classList.contains('iron-selected') || el.getAttribute('aria-selected') === 'true');
  const label = (el) => (el?.textContent || '').trim();
  const lyricsAvailable = () => {
    const h = headers()[1];
    return !!h && !h.hasAttribute('disabled') && h.getAttribute('aria-disabled') !== 'true';
  };

  let enabled = false;
  let started = false;
  let cfgRef = null;
  let leaveImmersive = () => {};
  let applySolo = () => {};
  let wasSolo = null;

  const start = () => {
    if (started) return;
    started = true;
    const root = document.documentElement;

    // ── The song under the cover ──
    const info = T.h('div', { id: 'tk-np-info' }, T.h('div', { class: 'np-title' }), T.h('div', { class: 'np-artist' }));
    const updateInfo = () => {
      const md = navigator.mediaSession?.metadata;
      info.querySelector('.np-title').textContent = md?.title || '';
      info.querySelector('.np-artist').textContent = md?.artist || '';
      const panel = T.$('ytmusic-player-page #main-panel');
      if (panel && info.parentElement !== panel) panel.append(info);
    };
    const later = () => [200, 1200, 3000].forEach((ms) => setTimeout(updateInfo, ms));
    document.addEventListener('takaro:dataloaded', later);
    document.addEventListener('loadedmetadata', later, true);

    // ── The buttons above the right side ──
    const pill = (text, onclick) => T.h('button', { class: 'np-pill', type: 'button', onclick }, text);
    const lyricsBtn = pill('', () => choose('lyrics'));
    const queueBtn = pill('', () => choose('queue'));
    const moreBtn = T.h('button', { class: 'np-pill np-icon', type: 'button', title: T.t('ui.np.more'), 'aria-label': T.t('ui.np.more'),
      onclick: (e) => openMenu(e.currentTarget) }, T.icon(ICONS.more, 20));
    const immersiveBtn = T.h('button', { class: 'np-pill np-icon', type: 'button', onclick: () => setImmersive(!immersive) });
    const panelBtn = T.h('button', { class: 'np-pill np-icon', type: 'button', onclick: () => setSolo(!cfgRef.solo) }, T.icon(ICONS.panel, 20));
    const bar = T.h('div', { id: 'tk-np-bar' }, lyricsBtn, queueBtn, moreBtn, panelBtn, immersiveBtn);

    // ── Side panel hidden (only the cover, centered) — remembered ──
    const setSolo = (on) => {
      if (!!cfgRef.solo !== on) {
        cfgRef.solo = on;
        T.save('now-playing', { solo: on });
      }
      applySolo();
    };
    applySolo = () => {
      const on = enabled && !!cfgRef.solo;
      root.classList.toggle('tk-np-solo', on);
      const key = on ? 'ui.np.showPanel' : 'ui.np.hidePanel';
      panelBtn.title = T.t(key);
      panelBtn.setAttribute('aria-label', T.t(key));
      panelBtn.classList.toggle('on', on);
      // YTM sizes the cover on window resize only: without this the cover stays at the old size
      // (or at 0) after the side panel comes back.
      if (wasSolo !== null && wasSolo !== on) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      wasSolo = on;
    };
    applySolo();

    const select = (i) => headers()[i]?.click();
    // The user's choice (lyrics or queue) is remembered; with "lyrics", songs without lyrics show the queue.
    const choose = (view) => {
      if (cfgRef.view !== view) {
        cfgRef.view = view;
        T.save('now-playing', { view });
      }
      if (cfgRef.solo) setSolo(false); // asking for lyrics / the queue brings the panel back
      select(view === 'lyrics' && lyricsAvailable() ? 1 : 0);
    };
    const applyView = () => {
      if (!enabled || !T.$('ytmusic-app-layout')?.hasAttribute('player-page-open')) return;
      const hs = headers();
      // Comments / related open: the user is reading them, leave it.
      if (hs.slice(2).some(isOn)) return;
      const want = cfgRef.view === 'queue' || !lyricsAvailable() ? 0 : 1;
      if (!isOn(hs[want])) select(want);
    };

    const refreshBar = () => {
      const hs = headers();
      if (!hs.length) return;
      lyricsBtn.textContent = label(hs[1]);
      queueBtn.textContent = label(hs[0]);
      lyricsBtn.disabled = !lyricsAvailable();
      lyricsBtn.classList.toggle('on', isOn(hs[1]));
      queueBtn.classList.toggle('on', isOn(hs[0]));
      moreBtn.classList.toggle('on', hs.slice(2).some(isOn));
      const content = T.$('ytmusic-player-page .content');
      if (content && bar.parentElement !== content) content.append(bar);
    };

    // ⋯ — the other tabs (comments, related), with YouTube Music's own names.
    let menu = null;
    let outside = null;
    const closeMenu = () => {
      menu?.remove();
      menu = null;
      if (outside) document.removeEventListener('pointerdown', outside, true);
      outside = null;
    };
    const openMenu = (anchor) => {
      if (menu) return closeMenu();
      const items = headers().slice(2).map((h, k) =>
        T.h('button', { type: 'button', class: isOn(h) ? 'on' : '', onclick: () => (select(k + 2), closeMenu()) }, label(h)));
      if (!items.length) return;
      menu = T.h('div', { id: 'tk-np-menu', role: 'menu' }, ...items);
      document.body.append(menu);
      const r = anchor.getBoundingClientRect();
      menu.style.top = `${r.bottom + 6}px`;
      menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
      // A click anywhere else closes it. A click on ⋯ itself is left to its own handler (which closes
      // it), or the menu would close here and open again right away.
      outside = (e) => {
        if (!menu?.contains(e.target) && !anchor.contains(e.target)) closeMenu();
      };
      document.addEventListener('pointerdown', outside, true);
    };

    // ── Immersive ──
    let immersive = false;
    const setImmersiveIcon = () => {
      const key = immersive ? 'ui.np.exitImmersive' : 'ui.np.immersive';
      immersiveBtn.title = T.t(key);
      immersiveBtn.setAttribute('aria-label', T.t(key));
      immersiveBtn.replaceChildren(T.icon(immersive ? ICONS.collapse : ICONS.expand, 20));
    };
    const setImmersive = (on) => {
      if (on === immersive) return;
      immersive = on;
      root.classList.toggle('tk-immersive', on);
      T.invoke('titlebar_action', { action: on ? 'fullscreen-on' : 'fullscreen-off' }).catch(() => {});
      setImmersiveIcon();
    };
    setImmersiveIcon();
    leaveImmersive = () => setImmersive(false);
    document.addEventListener('keydown', (e) => {
      if (immersive && e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setImmersive(false);
      }
    }, true);

    // ── Line the right side up with the cover and the song under it ──
    // The side panel starts at the cover's top and ends at the artist line's bottom; the buttons sit
    // just above it (in the page's top padding when the cover is that high).
    let last = '';
    let shift = 0;
    // Solo: how far the cover must move sideways so its centre lines up with the play button.
    const centre = (content) => {
      const main = T.$('ytmusic-player-page #main-panel');
      const play = T.$('ytmusic-player-bar #play-pause-button');
      let next = 0;
      if (document.documentElement.classList.contains('tk-np-solo') && main && play?.offsetWidth) {
        const m = main.getBoundingClientRect(), p = play.getBoundingClientRect();
        next = Math.round((p.left + p.width / 2) - (m.left - shift + m.width / 2));
      }
      if (next !== shift) { shift = next; content.style.setProperty('--tk-np-shift', `${next}px`); }
    };
    const align = () => {
      const content = T.$('ytmusic-player-page .content');
      if (enabled && content) centre(content);
      const side = T.$('ytmusic-player-page #side-panel');
      const cover = T.$('ytmusic-player-page ytmusic-player#player');
      if (!enabled || !content || !side || !cover || !info.isConnected) return;
      const c = content.getBoundingClientRect();
      // Where the side panel would start without our margin.
      const top0 = side.getBoundingClientRect().top - c.top - (parseFloat(getComputedStyle(side).marginTop) || 0);
      const coverTop = cover.getBoundingClientRect().top - c.top;
      const bottom = info.getBoundingClientRect().bottom - c.top;
      if (!(bottom > coverTop) || cover.offsetHeight < 50) return;
      const bar = 32 + 8; // the buttons' height and the gap under them
      const top = Math.max(coverTop, 2 + bar);
      if (top - top0 > c.height) return; // measured mid-layout: wait for the next pass
      const next = `${Math.round(top - top0)}|${Math.round(Math.max(200, bottom - top))}|${Math.round(top - bar)}`;
      if (next === last) return;
      last = next;
      const [m, h, b] = next.split('|');
      content.style.setProperty('--tk-np-top', `${m}px`);
      content.style.setProperty('--tk-np-h', `${h}px`);
      content.style.setProperty('--tk-np-bar', `${b}px`);
    };
    const ro = new ResizeObserver(() => requestAnimationFrame(align));
    T.waitFor('ytmusic-player-page #main-panel').then((panel) => ro.observe(panel));
    T.waitFor('ytmusic-player-page ytmusic-player#player').then((p) => ro.observe(p));
    T.waitFor('ytmusic-player-page .content').then((el) => ro.observe(el));
    ro.observe(info);
    // The cover can move without changing size (the song line appearing under it): check again a bit later.
    const realign = () => [100, 600, 1500].forEach((ms) => setTimeout(align, ms));
    document.addEventListener('takaro:dataloaded', realign);
    window.addEventListener('resize', realign);

    // ── Soft edges on the queue list and the chips row, only on the side that has more to scroll ──
    const fade = (el, before, after, pos, max) => {
      el.style.setProperty(before, `${Math.min(36, Math.max(0, pos))}px`);
      el.style.setProperty(after, `${Math.min(36, Math.max(0, max - pos))}px`);
    };
    const edges = () => {
      const list = T.$('ytmusic-player-page #tab-renderer');
      if (list) fade(list, '--tk-ft', '--tk-fb', list.scrollTop, list.scrollHeight - list.clientHeight);
      const chips = T.$('ytmusic-player-page #steering-chips #chips');
      if (chips) fade(chips, '--tk-fl', '--tk-fr', chips.scrollLeft, chips.scrollWidth - chips.clientWidth);
    };
    document.addEventListener('scroll', (e) => {
      if (e.target instanceof Element && e.target.matches('ytmusic-player-page #tab-renderer, ytmusic-player-page #steering-chips #chips')) edges();
    }, true);
    // The chips only scroll sideways: let the mouse wheel do that over them.
    document.addEventListener('wheel', (e) => {
      const chips = enabled && e.target instanceof Element && e.target.closest('ytmusic-player-page #steering-chips #chips');
      if (!chips || chips.scrollWidth <= chips.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = chips.scrollWidth - chips.clientWidth;
      if ((e.deltaY < 0 && chips.scrollLeft <= 0) || (e.deltaY > 0 && chips.scrollLeft >= max - 1)) return; // at the end: scroll the list
      e.preventDefault();
      chips.scrollLeft += e.deltaY;
    }, { passive: false, capture: true });

    // ── Keep everything in step with YouTube Music ──
    let queued = false;
    const sync = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (!enabled) return;
        refreshBar();
        updateInfo();
        align();
        edges();
      });
    };
    T.waitFor('ytmusic-player-page').then((page) =>
      new MutationObserver(sync).observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-selected'] }));
    T.waitFor('ytmusic-app-layout').then((layout) =>
      new MutationObserver(() => {
        const open = layout.hasAttribute('player-page-open');
        if (!open) setImmersive(false); // leaving the player page leaves immersive too
        else setTimeout(applyView, 300);
      }).observe(layout, { attributeFilter: ['player-page-open'] }));
    // A new song: lyrics or queue, once the lyrics plugin knows whether there are any.
    document.addEventListener('takaro:lyrics', () => setTimeout(applyView, 100));
    document.addEventListener('takaro:dataloaded', () => setTimeout(applyView, 2500));
    sync();
    later();
    realign();
  };

  T.register({
    id: 'now-playing',
    style: true, // listed in the Style tab
    defaults: { enabled: true, view: 'lyrics', solo: false },

    live(cfg) {
      cfgRef = cfg;
      enabled = !!cfg.enabled;
      if (enabled && !started) {
        T.css(CSS);
        start();
      }
      document.documentElement.classList.toggle('tk-np', enabled);
      applySolo();
      if (!enabled) leaveImmersive();
    },
  });
})();
