(() => {
  'use strict';

  const API_BASES = ['https://api.audius.co/v1', 'https://discoveryprovider.audius.co/v1'];
  const APP_NAME = 'veya_web_player';
  const DB_NAME = 'veya_library_v1';
  const DB_VERSION = 3;
  let libraryDB = null;
  const persistent = { favorites: [], playlists: [], history: [] };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass: [5, 4, 3, 1, 0, 0, 0, 1, 1, 1],
    vocal: [-2, -1, 0, 1, 2, 3, 3, 2, 1, 0],
    treble: [-2, -1, 0, 0, 0, 1, 2, 3, 4, 4],
    warm: [3, 2, 1, 1, 0, -1, -1, 0, 1, 1],
    rock: [4, 3, 1, -1, -1, 1, 2, 3, 3, 2]
  };

  const els = {
    searchInput: $('#searchInput'), searchSuggestions: $('#searchSuggestions'), clearSearch: $('#clearSearch'),
    views: { home: $('#homeView'), search: $('#searchView'), detail: $('#detailView'), library: $('#libraryView') },
    navItems: $$('[data-view]'), trendingGrid: $('#trendingGrid'), searchResults: $('#searchResults'),
    searchStatus: $('#searchStatus'), searchCount: $('#searchCount'), resultsToolbar: $('#resultsToolbar'),
    searchTypeTabs: $('#searchTypeTabs'), detailContent: $('#detailContent'),
    localResults: $('#localResults'), localToolbar: $('#localToolbar'), localCount: $('#localCount'),
    filePicker: $('#filePicker'), nowArt: $('#nowArt'), nowTitle: $('#nowTitle'), nowArtist: $('#nowArtist'),
    playButton: $('#playButton'), previousButton: $('#previousButton'), nextButton: $('#nextButton'),
    shuffleButton: $('#shuffleButton'), repeatButton: $('#repeatButton'), currentTime: $('#currentTime'), totalTime: $('#totalTime'),
    progressSlider: $('#progressSlider'), volumeSlider: $('#volumeSlider'), muteButton: $('#muteButton'),
    qualityChip: $('#qualityChip'), crossfadeButton: $('#crossfadeButton'), saveTrack: $('#saveTrack'),
    queueTrackTitle: $('#queueTrackTitle'), queueTrackArtist: $('#queueTrackArtist'), queueNowArt: $('#queueNowArt'),
    queueStateDot: $('.queue-state i'), queueList: $('#queueList'), queueCount: $('#queueCount'),
    settingsModal: $('#settingsModal'), crossfadeSwitch: $('#crossfadeSwitch'), crossfadeRange: $('#crossfadeRange'),
    crossfadeValue: $('#crossfadeValue'), spatialSwitch: $('#spatialSwitch'), normalizerSwitch: $('#normalizerSwitch'),
    eqEnabled: $('#eqEnabled'), eqPreset: $('#eqPreset'), eqBands: $('#eqBands'), toast: $('#toast'),
    qualityModal: $('#qualityModal'), playlistModal: $('#playlistModal'), mobilePlayer: $('#mobilePlayer'),
    queuePanel: $('.queue-panel'), queueBackdrop: $('#queueBackdrop')
  };

  const safeGet = (key, fallback = '') => {
    try { const value = localStorage.getItem(key); return value == null ? fallback : value; }
    catch (_) { return fallback; }
  };
  const safeSet = (key, value) => { try { localStorage.setItem(key, value); } catch (_) { /* Private browsing may disable storage. */ } };
  const safeRemove = (key) => { try { localStorage.removeItem(key); } catch (_) { /* Storage is optional. */ } };
  const readJSON = (key, fallback) => { try { return JSON.parse(safeGet(key, '')); } catch (_) { return fallback; } };

  const savedSettings = readJSON('veya_audio_settings', {});
  // Public catalogue reads work without a user-supplied key. Remove any key saved by older builds.
  safeRemove('veya_audius_key');

  const state = {
    apiBase: API_BASES[0],
    suggestionTimer: null,
    suggestionAbort: null,
    suggestionToken: 0,
    suggestionQuery: '',
    suggestions: [],
    highlightedSuggestion: -1,
    searchCatalog: { tracks: [], artists: [], albums: [] },
    searchTab: 'tracks',
    detailEntity: null,
    queueDrawerOpen: false,
    editingPlaylistId: null,
    openPlaylistId: null,
    pendingPlaylistTracks: null,
    sleepTimerMinutes: Number(savedSettings.sleepTimerMinutes) || 0,
    streamingPreference: savedSettings.streamingPreference === 'data' ? 'data' : 'best',
    sleepTimerDeadline: 0,
    sleepTimerId: null,
    deferredInstallPrompt: null,
    searchAbort: null,
    searchPageToken: 0,
    committedResults: [],
    committedQuery: '',
    queue: [],
    localTracks: [],
    activeTrack: null,
    activeDeck: 0,
    decks: [],
    deckLevels: [0, 0],
    audioContext: null,
    masterGain: null,
    normalizer: null,
    limiter: null,
    graphReady: false,
    graphPending: false,
    graphFailed: false,
    graphFailureMessageShown: false,
    isPlaying: false,
    isSeeking: false,
    shuffle: false,
    repeat: 'off',
    crossfade: savedSettings.crossfade !== false,
    fadeSeconds: Number.isFinite(savedSettings.fadeSeconds) ? Math.max(0, Math.min(12, savedSettings.fadeSeconds)) : 5,
    spatialEnabled: savedSettings.spatialEnabled === true,
    normalizerEnabled: savedSettings.normalizerEnabled === true,
    eqEnabled: savedSettings.eqEnabled === true,
    eqPreset: typeof savedSettings.eqPreset === 'string' ? savedSettings.eqPreset : 'custom',
    eqValues: Array.isArray(savedSettings.eqValues) && savedSettings.eqValues.length === 10 ? savedSettings.eqValues.map((n) => Math.max(-12, Math.min(12, Number(n) || 0))) : [...EQ_PRESETS.flat],
    volume: Number.isFinite(savedSettings.volume) ? Math.max(0, Math.min(1, savedSettings.volume)) : 0.78,
    muted: savedSettings.muted === true,
    fadeToken: 0,
    autoFadeKey: '',
    spatialFrame: 0,
    toastTimer: null,
    currentView: 'home',
    savedTracks: new Set(),
    libraryTab: 'local',
    historySort: 'recent',
    playlistCoverUrls: new Map(),
    coverEditingPlaylistId: null,
    lastSourceList: [],
    lastSourceIndex: -1,
    objectUrls: new Set(),
    userStartedAudio: false,
    lastFocused: null,
    restoringAppState: false,
    lastAppStateSave: 0,
    restorePosition: 0,
    playbackSessionId: '',
    lyrics: { trackKey: '', status: 'idle', lines: [], activeIndex: -1, offset: 0, synced: false, cache: new Map(), abort: null, manual: false }
  };

  function makeDeck() {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.playsInline = true;
    return { audio, source: null, filters: [], gain: null, panner: null };
  }
  state.decks = [makeDeck(), makeDeck()];

  function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3000);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  }

  function syncMobileTimeline(audio = state.decks[state.activeDeck]?.audio) {
    if (!audio) return;
    const slider = $('#mobileProgress');
    if (!state.isSeeking && Number.isFinite(audio.duration) && audio.duration > 0) {
      const progress = Math.round((audio.currentTime / audio.duration) * 1000);
      slider.value = progress;
      slider.style.setProperty('--range-progress', `${progress / 10}%`);
      $('#mobileCurrentTime').textContent = formatTime(audio.currentTime);
      $('#mobileTotalTime').textContent = formatTime(audio.duration);
    } else if (!Number.isFinite(audio.duration)) {
      $('#mobileCurrentTime').textContent = formatTime(audio.currentTime || 0);
      $('#mobileTotalTime').textContent = '0:00';
    }
  }

  function syncMobilePlayer() {
    const track = state.activeTrack;
    $('#mobilePlayerTitle').textContent = track?.title || 'Nothing playing';
    $('#mobilePlayerArtist').textContent = track?.artist || '';
    $('#mobilePlayerArt').innerHTML = track ? artworkMarkup(track) : '<span>V</span>';
    $('#mobileSaveTrack').textContent = track && state.savedTracks.has(trackKey(track)) ? '♥' : '♡';
    $('#mobileSaveTrack').classList.toggle('saved', Boolean(track && state.savedTracks.has(trackKey(track))));
    const play = $('[data-mobile-action="play"] svg');
    if (play) play.innerHTML = state.isPlaying ? '<path d="M7.5 5.5v13M16.5 5.5v13"/>' : '<path d="m8 5 11 7-11 7V5Z"/>';
    $('[data-mobile-action="shuffle"]')?.classList.toggle('active', state.shuffle);
    $('[data-mobile-action="repeat"]')?.classList.toggle('active', state.repeat !== 'off');
    syncMobileTimeline();
  }

  function openMobilePlayer() {
    syncMobilePlayer();
    $('#mobilePlayer').hidden = false;
    document.body.classList.add('mobile-player-open');
  }

  function closeMobilePlayer() {
    $('#mobilePlayer').hidden = true;
    document.body.classList.remove('mobile-player-open');
  }

  function extractArtwork(raw) {
    const artwork = raw?.artwork?.['480x480'] || raw?.artwork?.['150x150'] || raw?.artwork?.['1000x1000'] || raw?.artwork || '';
    return typeof artwork === 'string' ? artwork : '';
  }

  function normaliseTrack(raw, source = 'online') {
    if (!raw) return null;
    const artist = raw.user?.name || raw.user?.handle || raw.artist_name || raw.artist || 'Unknown artist';
    return {
      id: String(raw.id ?? `${source}-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      title: raw.title || raw.name || 'Untitled track',
      artist,
      album: raw.album?.name || raw.album_name || raw.release_title || '',
      duration: Number(raw.duration) || 0,
      artwork: extractArtwork(raw),
      source,
      streamable: raw.is_streamable !== false,
      downloadable: source !== 'local' && (raw.is_downloadable === true || raw.downloadable === true || raw.isDownloadable === true) && raw.is_download_gated !== true && raw.isDownloadGated !== true,
      originalAvailable: raw.is_original_available === true || raw.isOriginalAvailable === true || raw.originalAvailable === true,
      originalFilename: raw.orig_filename || raw.original_filename || raw.originalFilename || '',
      license: raw.license || raw.license_type || '',
      streamUrl: typeof (raw.stream_url || raw.streamUrl) === 'string' && /^https?:\/\//i.test(raw.stream_url || raw.streamUrl) ? (raw.stream_url || raw.streamUrl) : '',
      bitrate: Number(raw.bitrate || raw.bit_rate || raw.audio_bitrate) || 0,
      sampleRate: Number(raw.sample_rate || raw.sampleRate || raw.audio_sample_rate) || 0,
      bitDepth: Number(raw.bit_depth || raw.bitDepth) || 0,
      codec: raw.codec || raw.mime_type || raw.mimeType || '',
      fileSize: Number(raw.file_size || raw.fileSize || raw.size) || 0,
      offlineFrom: raw.offlineFrom || '',
      permalink: raw.permalink ? (/^https?:\/\//i.test(raw.permalink) ? raw.permalink : `https://audius.co${raw.permalink.startsWith('/') ? '' : '/'}${raw.permalink}`) : 'https://audius.co',
      genre: raw.genre || '',
      fileName: raw.fileName || '',
      fileType: raw.fileType || '',
      objectUrl: raw.objectUrl || '',
      raw
    };
  }

  function extractTrackArray(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    // Audius autocomplete returns a SearchModel (tracks.items), while the
    // track-search and trending endpoints generally return a plain array.
    const possible = [
      payload.tracks?.items, payload.tracks?.data, payload.tracks,
      payload.items, payload.data?.tracks?.items, payload.data?.tracks?.data,
      payload.data?.tracks, payload.data?.items, payload.results?.tracks?.items,
      payload.results?.tracks, payload.results?.items, payload.data,
      payload.results, payload.track, payload.entities
    ];
    for (const candidate of possible) {
      if (Array.isArray(candidate)) return candidate;
      if (candidate && Array.isArray(candidate.items)) return candidate.items;
      if (candidate && Array.isArray(candidate.data)) return candidate.data;
      if (candidate && Array.isArray(candidate.tracks)) return candidate.tracks;
    }
    return [];
  }

  function extractEntityItems(payload, key) {
    const value = payload?.[key] ?? payload?.data?.[key] ?? payload?.results?.[key];
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.items)) return value.items;
    if (Array.isArray(value?.data)) return value.data;
    return [];
  }

  function normaliseArtist(raw) {
    if (!raw) return null;
    const picture = raw.picture || raw.profile_picture?.['480x480'] || raw.profile_picture?.['150x150'] || raw.profile_picture?.['1000x1000'] || raw.profile_picture || '';
    const cover = raw.cover || raw.cover_photo?.['1280x'] || raw.cover_photo?.['1240x260'] || raw.cover_photo || '';
    return { id: String(raw.id || raw.user_id || ''), name: raw.name || raw.handle || 'Unknown artist', handle: raw.handle || '', picture: typeof picture === 'string' ? picture : '', cover: typeof cover === 'string' ? cover : '', bio: raw.bio || '', location: raw.location || '', trackCount: Number(raw.track_count || raw.trackCount) || 0, albumCount: Number(raw.album_count || raw.albumCount) || 0, verified: raw.is_verified === true || raw.verified === true, raw };
  }

  function normaliseAlbum(raw) {
    if (!raw) return null;
    const artwork = extractArtwork(raw) || raw.cover_art?.['480x480'] || raw.cover_art?.['150x150'] || '';
    const resolvedArtwork = artwork || (typeof raw.cover_art === 'string' ? raw.cover_art : '');
    return { id: String(raw.id || raw.playlist_id || ''), title: raw.playlist_name || raw.name || raw.title || 'Untitled album', artwork: typeof resolvedArtwork === 'string' ? resolvedArtwork : '', artist: raw.user?.name || raw.user?.handle || raw.artist_name || 'Unknown artist', artistId: String(raw.user?.id || raw.user_id || ''), trackCount: Number(raw.total_tracks || raw.track_count || raw.playlist_contents?.track_count) || 0, releaseDate: raw.release_date || raw.created_at || '', description: raw.description || '', raw };
  }

  function entityItems(bucket) {
    if (Array.isArray(bucket)) return bucket;
    if (Array.isArray(bucket?.items)) return bucket.items;
    if (Array.isArray(bucket?.data)) return bucket.data;
    return [];
  }

  function trackKey(track) { return `${track?.source || 'online'}:${track?.id || ''}`; }

  async function apiFetch(path, signal) {
    let lastError = new Error('Could not connect to the music catalogue.');
    const baseOrder = [state.apiBase, ...API_BASES.filter((base) => base !== state.apiBase)];
    for (const base of baseOrder) {
      if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
      try {
        const url = new URL(`${base}${path}`);
        url.searchParams.set('app_name', APP_NAME);
        const response = await fetch(url.toString(), { method: 'GET', signal, mode: 'cors', cache: 'no-store' });
        if (!response.ok) {
          const statusText = response.status === 429 ? 'The catalogue is receiving too many requests. Try again shortly.' : `Music service returned ${response.status}.`;
          throw new Error(statusText);
        }
        const json = await response.json();
        if (json?.data !== undefined) { state.apiBase = base; return json.data; }
        throw new Error('The music service returned an unexpected response.');
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  async function fetchAutocomplete(query, signal) {
    const params = new URLSearchParams({ query, kind: 'tracks', limit: '8', sort_method: 'relevant' });
    const data = await apiFetch(`/search/autocomplete?${params.toString()}`, signal);
    return extractTrackArray(data).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable).slice(0, 8);
  }

  async function fetchFullSearch(query, signal) {
    const params = new URLSearchParams({ query, kind: 'all', limit: '30', sort_method: 'relevant' });
    const data = await apiFetch(`/search/full?${params.toString()}`, signal);
    const tracks = entityItems(data?.tracks).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable);
    const artists = entityItems(data?.users).map(normaliseArtist).filter((artist) => artist?.id);
    const albumItems = [...entityItems(data?.albums), ...entityItems(data?.playlists).filter(item => item?.is_album === true)];
    const albums = [...new Map(albumItems.map(item => normaliseAlbum(item)).filter(album => album?.id).map(album => [album.id, album])).values()];
    if (!tracks.length && !artists.length && !albums.length) {
      const fallbackParams = new URLSearchParams({ query, limit: '30', sort_method: 'relevant' });
      const fallback = await apiFetch(`/tracks/search?${fallbackParams.toString()}`, signal);
      tracks.push(...extractTrackArray(fallback).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable));
    }
    return { tracks, artists, albums };
  }

  function parseLrc(text) {
    const lines = [];
    let offset = 0;
    const rawLines = String(text || '').replace(/\r/g, '').split('\n');
    for (const rawLine of rawLines) {
      const offsetMatch = rawLine.match(/^\[offset:([+-]?\d+)\]/i);
      if (offsetMatch) { offset = Number(offsetMatch[1]) || 0; continue; }
      const stamps = [...rawLine.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      if (!stamps.length) continue;
      const lyricText = rawLine.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();
      if (!lyricText) continue;
      for (const stamp of stamps) {
        const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
        const time = Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + fraction + offset / 1000);
        lines.push({ time, text: lyricText });
      }
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  function lyricsPlainLines(text) {
    return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(text => ({ time: null, text }));
  }

  function renderLyricsMessage(message, detail = '') {
    $('#lyricsBody').innerHTML = `<div class="lyrics-message"><strong>${escapeHtml(message)}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ''}</div>`;
    $('#lyricsSource').textContent = 'Lyrics unavailable';
    $('#lyricsSyncStatus').textContent = 'You can import a local .LRC file';
  }

  function renderLyricsLines() {
    const lines = state.lyrics.lines;
    if (!lines.length) { renderLyricsMessage('No lyrics found for this track.', 'Lyrics availability varies by song.'); return; }
    $('#lyricsBody').innerHTML = `<div class="lyrics-lines ${state.lyrics.synced ? 'is-synced' : 'is-plain'}">${lines.map((line, index) => `<button type="button" class="lyrics-line" data-lyric-index="${index}" ${line.time == null ? 'disabled' : ''}>${escapeHtml(line.text)}</button>`).join('')}</div>`;
    $('#lyricsBody').querySelectorAll('[data-lyric-index]').forEach(button => button.addEventListener('click', () => {
      const line = state.lyrics.lines[Number(button.dataset.lyricIndex)];
      const audio = state.decks[state.activeDeck]?.audio;
      if (line && line.time != null && audio && Number.isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, Math.max(0, line.time));
    }));
    $('#lyricsSource').textContent = state.lyrics.manual ? 'Imported lyrics' : state.lyrics.synced ? 'LRCLIB · synced' : 'LRCLIB · not synced';
    $('#lyricsSyncStatus').textContent = state.lyrics.synced ? 'Tap a line to jump to that moment' : 'Unsynced lyrics';
    state.lyrics.activeIndex = -1;
    syncLiveLyrics(true);
  }

  function syncLiveLyrics(force = false) {
    if (!state.lyrics.synced || !state.lyrics.lines.length) return;
    const currentTime = state.decks[state.activeDeck]?.audio.currentTime || 0;
    const lines = state.lyrics.lines;
    let low = 0, high = lines.length - 1, active = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= currentTime) { active = mid; low = mid + 1; }
      else high = mid - 1;
    }
    if (!force && active === state.lyrics.activeIndex) return;
    state.lyrics.activeIndex = active;
    const container = $('#lyricsBody');
    const nodes = container.querySelectorAll('.lyrics-line');
    nodes.forEach((node, index) => {
      node.classList.toggle('is-active', index === active);
      node.classList.toggle('is-past', active >= 0 && index < active);
      node.classList.toggle('is-next', active >= 0 && index > active);
      if (index === active) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    });
    if (active >= 0 && nodes[active]) {
      const target = nodes[active];
      const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
      container.scrollTo({ top: Math.max(0, top - container.clientHeight / 2 + target.offsetHeight / 2), behavior: force ? 'auto' : 'smooth' });
    }
  }

  async function fetchLrclibLyrics(track, signal) {
    const params = new URLSearchParams({ track_name: track.title, artist_name: track.artist });
    if (track.album) params.set('album_name', track.album);
    if (Number(track.duration) > 0) params.set('duration', String(Math.round(track.duration)));
    const headers = { 'Lrclib-Client': 'Veya Web Player/2.1' };
    const response = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { signal, headers, mode: 'cors' });
    if (response.status === 429) throw new Error('Lyrics service is busy. Please try again shortly.');
    if (response.ok) return response.json();
    if (response.status !== 404) throw new Error(`Lyrics service returned ${response.status}.`);

    // A catalog duration may differ slightly from the lyrics record. Search
    // can recover an unambiguous exact title/artist match without guessing a remix.
    const query = new URLSearchParams({ q: `${track.title} ${track.artist === 'Local file' ? '' : track.artist}`.trim() });
    const searchResponse = await fetch(`https://lrclib.net/api/search?${query.toString()}`, { signal, headers, mode: 'cors' });
    if (searchResponse.status === 429) throw new Error('Lyrics service is busy. Please try again shortly.');
    if (!searchResponse.ok) return null;
    const results = await searchResponse.json();
    if (!Array.isArray(results)) return null;
    const clean = value => String(value || '').toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const title = clean(track.title);
    const artist = clean(track.artist);
    const candidates = results.filter(item => clean(item.trackName) === title && (track.artist === 'Local file' || clean(item.artistName) === artist));
    const durationMatches = candidates.filter(item => track.duration && item.duration && Math.abs(Number(item.duration) - Number(track.duration)) <= 8);
    const pool = track.artist === 'Local file' ? durationMatches : (durationMatches.length ? durationMatches : candidates.filter(item => !track.duration || !item.duration));
    if (!pool.length || (track.artist === 'Local file' && pool.length !== 1)) return null;
    pool.sort((a, b) => Math.abs((Number(a.duration) || 0) - (Number(track.duration) || 0)) - Math.abs((Number(b.duration) || 0) - (Number(track.duration) || 0)));
    if (pool.length > 1 && Math.abs((Number(pool[0].duration) || 0) - (Number(pool[1].duration) || 0)) < 0.5 && clean(pool[0].albumName) !== clean(pool[1].albumName)) return null;
    return pool[0];
  }

  async function loadLyricsForTrack(track = state.activeTrack, force = false) {
    if (!track) { renderLyricsMessage('Choose a song first.'); return; }
    const key = trackKey(track);
    const lyrics = state.lyrics;
    if (!force && lyrics.trackKey === key && lyrics.status === 'ready') return;
    if (lyrics.abort) lyrics.abort.abort();
    lyrics.abort = new AbortController();
    lyrics.trackKey = key;
    lyrics.status = 'loading';
    lyrics.lines = [];
    lyrics.activeIndex = -1;
    lyrics.manual = false;
    $('#lyricsTitle').textContent = track.title;
    $('#lyricsArtist').textContent = track.artist;
    $('#lyricsArtwork').innerHTML = artworkMarkup(track, 'art-fallback');
    $('#lyricsBody').innerHTML = '<div class="lyrics-message"><span class="loader"></span><strong>Finding lyrics…</strong></div>';
    $('#lyricsSource').textContent = 'Searching';
    $('#lyricsSyncStatus').textContent = 'Matching title, artist and duration';
    const cached = lyrics.cache.get(key);
    if (!force && cached) {
      Object.assign(lyrics, cached, { trackKey: key, status: 'ready' });
      renderLyricsLines();
      return;
    }
    try {
      if (!libraryDB) await openLibraryDB();
      const imported = await localFileRequest('readonly', store => store.get(key), 'lyrics').catch(() => null);
      if (imported?.syncedLyrics || imported?.plainLyrics) {
        const parsed = parseLrc(imported.syncedLyrics || '');
        Object.assign(lyrics, { lines: parsed.length ? parsed : lyricsPlainLines(imported.plainLyrics || ''), synced: parsed.length > 0, manual: true, status: 'ready', offset: 0 });
        lyrics.cache.set(key, { lines: lyrics.lines, synced: lyrics.synced, manual: true });
        renderLyricsLines();
        return;
      }
      const data = await fetchLrclibLyrics(track, lyrics.abort.signal);
      if (lyrics.trackKey !== key || lyrics.abort.signal.aborted) return;
      if (!data) {
        lyrics.status = 'ready';
        lyrics.cache.set(key, { lines: [], synced: false, manual: false });
        renderLyricsMessage('No lyrics found for this track.', 'Try importing a matching .LRC file.');
        return;
      }
      const parsed = parseLrc(data.syncedLyrics || '');
      const plain = lyricsPlainLines(data.plainLyrics || '');
      lyrics.lines = parsed.length ? parsed : plain;
      lyrics.synced = parsed.length > 0;
      lyrics.manual = false;
      lyrics.status = 'ready';
      lyrics.cache.set(key, { lines: lyrics.lines, synced: lyrics.synced, manual: false });
      renderLyricsLines();
    } catch (error) {
      if (error?.name === 'AbortError') return;
      lyrics.status = 'error';
      renderLyricsMessage('Could not load lyrics.', error?.message || 'Check your connection and try again.');
    }
  }

  async function importLyricsFile(file) {
    const track = state.activeTrack;
    if (!track || !file) return;
    const text = await file.text();
    const parsed = parseLrc(text);
    if (!parsed.length) { toast('This file does not contain valid LRC timestamps.'); return; }
    const key = trackKey(track);
    try {
      if (!libraryDB) await openLibraryDB();
      await localFileRequest('readwrite', store => store.put({ id: key, syncedLyrics: text, plainLyrics: '', updatedAt: Date.now() }), 'lyrics');
      Object.assign(state.lyrics, { trackKey: key, status: 'ready', lines: parsed, synced: true, manual: true, abort: null });
      state.lyrics.cache.set(key, { lines: parsed, synced: true, manual: true });
      renderLyricsLines();
      toast('Synced lyrics saved to this device.');
    } catch (error) { toast(error?.message || 'Could not save lyrics on this device.'); }
  }

  function openLyrics() {
    $('#lyricsModal').hidden = false;
    document.body.style.overflow = 'hidden';
    loadLyricsForTrack(state.activeTrack);
  }

  function closeLyrics() {
    $('#lyricsModal').hidden = true;
    document.body.style.overflow = '';
  }

  function artworkMarkup(track, className = 'art-fallback') {
    if (track?.artwork) {
      return `<img src="${escapeHtml(track.artwork)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove();this.parentElement.classList.add('art-image-failed')">`;
    }
    return `<span class="${className}">${track?.source === 'local' ? '♫' : 'V'}</span>`;
  }

  function openView(view) {
    if (!els.views[view]) view = 'home';
    state.currentView = view;
    Object.entries(els.views).forEach(([name, element]) => element.classList.toggle('active-view', name === view));
    els.navItems.forEach((button) => button.classList.toggle('active', button.dataset.view === view));
    if (view === 'library') renderLocalLibrary();
    if (view === 'search') els.searchInput.focus({ preventScroll: true });
    if (view === 'search' && !state.committedQuery) {
      els.searchStatus.textContent = 'Type a track, artist or album. Press Enter to see the full results.';
      els.searchCount.textContent = '';
      els.resultsToolbar.hidden = true;
      if (!els.searchResults.children.length) els.searchResults.innerHTML = '';
    }
    els.searchSuggestions.hidden = true;
    els.searchInput.setAttribute('aria-expanded', 'false');
    saveAppState();
  }

  function showCommittedSearch(catalog, query) {
    if (Array.isArray(catalog)) catalog = { tracks: catalog, artists: [], albums: [] };
    state.searchCatalog = {
      tracks: Array.isArray(catalog?.tracks) ? catalog.tracks : [],
      artists: Array.isArray(catalog?.artists) ? catalog.artists : [],
      albums: Array.isArray(catalog?.albums) ? catalog.albums : []
    };
    state.committedResults = state.searchCatalog.tracks;
    state.committedQuery = query;
    const counts = state.searchCatalog;
    const total = counts.tracks.length + counts.artists.length + counts.albums.length;
    els.searchCount.textContent = `${total} RESULT${total === 1 ? '' : 'S'}`;
    els.searchStatus.textContent = total ? `Results for “${query}”.` : `No results found for “${query}”. Try another title, artist or album.`;
    els.searchTypeTabs.hidden = total === 0;
    $('#searchTrackCount').textContent = counts.tracks.length;
    $('#searchArtistCount').textContent = counts.artists.length;
    $('#searchAlbumCount').textContent = counts.albums.length;
    state.searchTab = counts.tracks.length ? 'tracks' : counts.artists.length ? 'artists' : 'albums';
    renderSearchTab();
    saveAppState();
  }

  function renderArtistCards(container, artists) {
    if (!artists.length) { container.innerHTML = '<div class="empty-state compact-empty"><strong>No artists found.</strong></div>'; return; }
    container.innerHTML = artists.map((artist, index) => `<button class="artist-card" data-artist-index="${index}" type="button"><span class="artist-card-image">${artist.picture ? `<img src="${escapeHtml(artist.picture)}" alt="" loading="lazy" onerror="this.remove()">` : '<span>♫</span>'}</span><strong>${escapeHtml(artist.name)}${artist.verified ? '<i class="verified-mark" aria-label="Verified">✓</i>' : ''}</strong><small>${artist.trackCount ? `${artist.trackCount} tracks` : 'Artist'}</small></button>`).join('');
    $$('[data-artist-index]', container).forEach(button => button.addEventListener('click', () => openArtistProfile(artists[Number(button.dataset.artistIndex)])));
  }

  function renderAlbumCards(container, albums) {
    if (!albums.length) { container.innerHTML = '<div class="empty-state compact-empty"><strong>No albums found.</strong></div>'; return; }
    container.innerHTML = albums.map((album, index) => `<button class="album-card" data-album-index="${index}" type="button"><span class="album-card-image">${album.artwork ? `<img src="${escapeHtml(album.artwork)}" alt="" loading="lazy" onerror="this.remove()">` : '<span>♫</span>'}</span><strong>${escapeHtml(album.title)}</strong><small>${escapeHtml(album.artist)}</small></button>`).join('');
    $$('[data-album-index]', container).forEach(button => button.addEventListener('click', () => openAlbumPage(albums[Number(button.dataset.albumIndex)])));
  }

  async function openArtistProfile(artistLike) {
    const artist = typeof artistLike === 'string' ? { id: artistLike } : artistLike;
    if (!artist?.id) return;
    state.detailEntity = { type: 'artist', id: artist.id, name: artist.name || artist.handle || 'Artist', handle: artist.handle || '' };
    openView('detail');
    els.detailContent.innerHTML = '<div class="detail-loading"><span class="loader"></span><span>Loading artist…</span></div>';
    try {
      const [profileData, tracksData, albumsData] = await Promise.all([
        apiFetch(`/users/${encodeURIComponent(artist.id)}`),
        apiFetch(`/users/${encodeURIComponent(artist.id)}/tracks?limit=50&sort_method=popular`),
        apiFetch(`/users/${encodeURIComponent(artist.id)}/albums?limit=20&sort_method=popular`).catch(() => [])
      ]);
      const profile = normaliseArtist(profileData?.user || profileData?.data || profileData || artist) || artist;
      const tracks = extractTrackArray(tracksData).map(item => normaliseTrack(item.track || item)).filter(track => track?.streamable);
      const albums = entityItems(albumsData).map(normaliseAlbum).filter(album => album?.id);
      const cover = profile.cover || '';
      els.detailContent.innerHTML = `
        <button class="detail-back" data-detail-back type="button">← Back</button>
        <section class="artist-detail-hero" ${cover ? `style="--artist-cover:url('${escapeHtml(cover)}')"` : ''}>
          <div class="artist-detail-avatar">${profile.picture ? `<img src="${escapeHtml(profile.picture)}" alt="">` : '♫'}</div>
          <div class="artist-detail-copy"><span class="detail-kicker">ARTIST</span><h1>${escapeHtml(profile.name)}${profile.verified ? '<i class="verified-mark" aria-label="Verified">✓</i>' : ''}</h1><span>${profile.handle ? `@${escapeHtml(profile.handle)}` : 'Audius artist'}${profile.trackCount ? ` · ${profile.trackCount} tracks` : ''}</span>${profile.bio ? `<p>${escapeHtml(profile.bio)}</p>` : ''}</div>
          <button class="primary-button" id="playArtist" ${tracks.length ? '' : 'disabled'}>▶ Play tracks</button>
        </section>
        ${albums.length ? `<section class="detail-section"><div class="section-heading"><h2>Albums</h2><span class="section-meta">${albums.length}</span></div><div class="album-shelf-grid detail-albums" id="artistAlbums"></div></section>` : ''}
        <section class="detail-section"><div class="section-heading"><h2>Popular tracks</h2><span class="section-meta">${tracks.length} TRACKS</span></div><div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div><div class="results-list" id="artistTracks"></div></section>`;
      if (albums.length) renderAlbumCards($('#artistAlbums'), albums);
      renderRows($('#artistTracks'), tracks, { empty: '<div class="empty-state"><strong>No public tracks found.</strong></div>' });
      $('#playArtist')?.addEventListener('click', () => { if (tracks.length) playFromList(tracks, 0, { manual: true }); });
      $('[data-detail-back]')?.addEventListener('click', goBackFromDetail);
      saveAppState();
    } catch (error) {
      els.detailContent.innerHTML = `<button class="detail-back" data-detail-back type="button">← Back</button><div class="empty-state"><strong>Artist page unavailable.</strong><span>${escapeHtml(error?.message || 'Could not load this artist right now.')}</span></div>`;
      $('[data-detail-back]')?.addEventListener('click', goBackFromDetail);
    }
  }

  async function openAlbumPage(albumLike) {
    const album = typeof albumLike === 'string' ? { id: albumLike } : albumLike;
    if (!album?.id) return;
    state.detailEntity = { type: 'album', id: album.id, title: album.title || album.playlist_name || 'Album' };
    openView('detail');
    els.detailContent.innerHTML = '<div class="detail-loading"><span class="loader"></span><span>Loading album…</span></div>';
    try {
      const [albumData, tracksData] = await Promise.all([
        apiFetch(`/playlists/${encodeURIComponent(album.id)}`),
        apiFetch(`/playlists/${encodeURIComponent(album.id)}/tracks?limit=100`)
      ]);
      const raw = albumData?.playlist || albumData?.album || albumData?.data || albumData || album.raw || album;
      const info = normaliseAlbum(raw) || album;
      const tracks = extractTrackArray(tracksData).map(item => normaliseTrack(item.track || item)).filter(track => track?.streamable);
      const artistRaw = raw.user || { id: info.artistId, name: info.artist };
      els.detailContent.innerHTML = `
        <button class="detail-back" data-detail-back type="button">← Back</button>
        <section class="album-detail-hero">
          <div class="album-detail-art">${info.artwork ? `<img src="${escapeHtml(info.artwork)}" alt="">` : '♫'}</div>
          <div class="album-detail-copy"><span class="detail-kicker">ALBUM</span><h1>${escapeHtml(info.title)}</h1><button class="detail-artist-link" id="albumArtistLink" type="button">${escapeHtml(info.artist)}</button><span>${tracks.length || info.trackCount || '—'} tracks${info.releaseDate ? ` · ${escapeHtml(String(info.releaseDate).slice(0, 4))}` : ''}</span>${info.description ? `<p>${escapeHtml(info.description)}</p>` : ''}</div>
          <button class="primary-button" id="playAlbum" ${tracks.length ? '' : 'disabled'}>▶ Play album</button>
        </section>
        <div class="album-detail-toolbar"><button class="secondary-button" id="queueAlbum" ${tracks.length ? '' : 'disabled'}>Add album to queue</button></div>
        <div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div><div class="results-list" id="albumTracks"></div>`;
      renderRows($('#albumTracks'), tracks, { empty: '<div class="empty-state"><strong>No playable tracks in this album.</strong></div>' });
      $('#playAlbum')?.addEventListener('click', () => { if (tracks.length) playFromList(tracks, 0, { manual: true }); });
      $('#queueAlbum')?.addEventListener('click', () => { tracks.forEach(track => enqueueTrack(track, false)); toast(`Added ${tracks.length} tracks to the queue.`); });
      $('#albumArtistLink')?.addEventListener('click', () => { if (artistRaw?.id) openArtistProfile(normaliseArtist(artistRaw)); });
      $('[data-detail-back]')?.addEventListener('click', goBackFromDetail);
      saveAppState();
    } catch (error) {
      els.detailContent.innerHTML = `<button class="detail-back" data-detail-back type="button">← Back</button><div class="empty-state"><strong>Album page unavailable.</strong><span>${escapeHtml(error?.message || 'Could not load this album right now.')}</span></div>`;
      $('[data-detail-back]')?.addEventListener('click', goBackFromDetail);
    }
  }

  function goBackFromDetail() {
    state.detailEntity = null;
    const target = state.committedQuery ? 'search' : 'home';
    openView(target);
  }

  async function loadPopularArtists() {
    try {
      const data = await apiFetch('/users/top?limit=8');
      const artists = entityItems(data).map(normaliseArtist).filter(artist => artist?.id).slice(0, 8);
      if (!artists.length) return;
      $('#artistShelf').hidden = false;
      renderArtistCards($('#homeArtists'), artists);
    } catch (_) { /* Discovery shelves are optional and should not block playback. */ }
  }

  async function loadPopularAlbums() {
    try {
      const data = await apiFetch('/playlists/trending?limit=24');
      const albums = entityItems(data).filter(item => item?.is_album === true).map(normaliseAlbum).filter(album => album?.id).slice(0, 8);
      if (!albums.length) return;
      $('#albumShelf').hidden = false;
      renderAlbumCards($('#homeAlbums'), albums);
    } catch (_) { /* Albums remain discoverable through search. */ }
  }

  function renderSearchTab() {
    $$('.search-type-tab').forEach(button => button.classList.toggle('active', button.dataset.searchTab === state.searchTab));
    els.resultsToolbar.hidden = state.searchTab !== 'tracks' || !state.searchCatalog.tracks.length;
    if (state.searchTab === 'tracks') {
      renderRows(els.searchResults, state.searchCatalog.tracks, { empty: '<div class="empty-state"><strong>No tracks found.</strong><span>Try a different spelling or search by artist.</span></div>' });
    } else if (state.searchTab === 'artists') {
      renderArtistCards(els.searchResults, state.searchCatalog.artists);
    } else {
      renderAlbumCards(els.searchResults, state.searchCatalog.albums);
    }
  }

  function setSearchDropdownVisible(visible) {
    els.searchSuggestions.hidden = !visible;
    els.searchInput.setAttribute('aria-expanded', String(visible));
  }

  function renderSuggestions(tracks, query) {
    state.suggestions = tracks;
    state.suggestionQuery = query;
    state.highlightedSuggestion = -1;
    if (!tracks.length) {
      els.searchSuggestions.innerHTML = `<div class="suggestion-empty">No matching tracks for “${escapeHtml(query)}”. Try another search.</div>`;
      setSearchDropdownVisible(true);
      return;
    }
    els.searchSuggestions.innerHTML = `
      <div class="suggestion-heading"><span>LIVE TRACK MATCHES</span><span>${tracks.length} RESULTS</span></div>
      ${tracks.map((track, index) => `
        <div class="suggestion-item">
          <button class="suggestion-main" type="button" role="option" aria-selected="false" data-suggestion-index="${index}">
            <span class="suggestion-art">${artworkMarkup(track)}</span>
            <span class="suggestion-copy"><strong>${escapeHtml(track.title)}</strong><span>${escapeHtml(track.artist)}</span></span>
            <span class="suggestion-play" aria-hidden="true">▶</span>
          </button>
          <button class="suggestion-download" type="button" data-download-suggestion="${index}" aria-label="Download ${escapeHtml(track.title)}" title="${track.downloadable ? (track.originalAvailable ? 'Download original audio' : 'Download available audio') : 'Artist has not enabled downloads'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 18v2h16v-2"/></svg></button>
        </div>`).join('')}`;
    setSearchDropdownVisible(true);
    $$('[data-suggestion-index]', els.searchSuggestions).forEach((button) => {
      button.addEventListener('click', () => chooseSuggestion(Number(button.dataset.suggestionIndex)));
    });
    $$('[data-download-suggestion]', els.searchSuggestions).forEach((button) => {
      button.addEventListener('click', (event) => { event.stopPropagation(); downloadTrack(tracks[Number(button.dataset.downloadSuggestion)]); });
    });
  }

  function renderSuggestionLoading(query) {
    els.searchSuggestions.innerHTML = `<div class="suggestion-loading"><span class="loader"></span><span>Finding tracks for “${escapeHtml(query)}”…</span></div>`;
    setSearchDropdownVisible(true);
  }

  function chooseSuggestion(index) {
    const track = state.suggestions[index];
    if (!track) return;
    setSearchDropdownVisible(false);
    // Choosing a dropdown result starts that track directly; it does not
    // commit a full-page search. Manual selection pauses the previous song.
    playFromList(state.suggestions, index, { manual: true });
  }

  function highlightSuggestion(index) {
    const buttons = $$('[data-suggestion-index]', els.searchSuggestions);
    if (!buttons.length) return;
    const nextIndex = (index + buttons.length) % buttons.length;
    state.highlightedSuggestion = nextIndex;
    buttons.forEach((button, buttonIndex) => {
      const active = buttonIndex === nextIndex;
      button.classList.toggle('is-highlighted', active);
      button.setAttribute('aria-selected', String(active));
    });
    buttons[nextIndex].scrollIntoView({ block: 'nearest' });
  }

  function handleSearchInput() {
    const query = els.searchInput.value.trim();
    els.searchInput.closest('.search-box').classList.toggle('has-value', Boolean(query));
    clearTimeout(state.suggestionTimer);
    state.suggestionToken += 1;
    state.searchPageToken += 1;
    if (state.suggestionAbort) state.suggestionAbort.abort();
    if (state.searchAbort) state.searchAbort.abort();
    state.suggestions = [];
    state.suggestionQuery = '';
    state.highlightedSuggestion = -1;
    if (query.length < 2) {
      setSearchDropdownVisible(false);
      return;
    }
    renderSuggestionLoading(query);
    const token = state.suggestionToken;
    state.suggestionTimer = setTimeout(() => runSuggestionSearch(query, token), 260);
  }

  async function runSuggestionSearch(query, token) {
    const controller = new AbortController();
    state.suggestionAbort = controller;
    try {
      const tracks = await fetchAutocomplete(query, controller.signal);
      if (token !== state.suggestionToken || query !== els.searchInput.value.trim()) return;
      renderSuggestions(tracks, query);
    } catch (error) {
      if (error?.name === 'AbortError' || token !== state.suggestionToken) return;
      els.searchSuggestions.innerHTML = `<div class="suggestion-empty">Search is temporarily unavailable. Check your connection, then try again.</div>`;
      setSearchDropdownVisible(true);
    }
  }

  async function commitSearch() {
    const query = els.searchInput.value.trim();
    if (query.length < 2) {
      toast('Type at least two characters to search.');
      els.searchInput.focus();
      return;
    }
    clearTimeout(state.suggestionTimer);
    if (state.suggestionAbort) state.suggestionAbort.abort();
    state.searchPageToken += 1;
    const token = state.searchPageToken;
    if (state.searchAbort) state.searchAbort.abort();
    const controller = new AbortController();
    state.searchAbort = controller;
    setSearchDropdownVisible(false);
    openView('search');
    els.searchCount.textContent = 'SEARCHING';
    els.searchStatus.textContent = `Searching the full catalogue for “${query}”…`;
    els.resultsToolbar.hidden = true;
    els.searchResults.innerHTML = `<div class="loading-card"><span class="loader"></span><span>Gathering the full results…</span></div>`;
    try {
      const catalog = await fetchFullSearch(query, controller.signal);
      if (token !== state.searchPageToken || query !== els.searchInput.value.trim()) return;
      showCommittedSearch(catalog, query);
    } catch (error) {
      if (error?.name === 'AbortError' || token !== state.searchPageToken) return;
      els.searchCount.textContent = 'UNAVAILABLE';
      els.searchStatus.textContent = 'The catalogue could not be reached. Check your connection and try again.';
      els.resultsToolbar.hidden = true;
      els.searchResults.innerHTML = `<div class="empty-state"><div class="empty-disc">⌁</div><strong>Search could not finish.</strong><span>${escapeHtml(error.message || 'Please try again in a moment.')}</span></div>`;
    }
  }

  function renderTrackCards(container, tracks) {
    container.innerHTML = tracks.map((track, index) => `
      <article class="track-card" data-track-index="${index}" tabindex="0" role="button" aria-label="Play ${escapeHtml(track.title)} by ${escapeHtml(track.artist)}">
        <div class="track-card-art">${artworkMarkup(track)}<button class="track-card-play" type="button" data-play-card="${index}" aria-label="Play ${escapeHtml(track.title)}">▶</button><button class="track-card-download" type="button" data-download-card="${index}" aria-label="Download ${escapeHtml(track.title)}" title="${track.downloadable ? (track.originalAvailable ? 'Download original audio' : 'Download available audio') : 'Artist has not enabled downloads'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 18v2h16v-2"/></svg></button></div>
        <div class="track-card-info"><strong>${escapeHtml(track.title)}</strong><span>${escapeHtml(track.artist)}</span></div>
      </article>`).join('');
    $$('.track-card', container).forEach((card) => {
      const index = Number(card.dataset.trackIndex);
      card.addEventListener('click', (event) => {
        if (event.target.closest('[data-download-card]')) { event.stopPropagation(); downloadTrack(tracks[index]); return; }
        if (event.target.closest('[data-play-card]') || event.target.closest('.track-card')) playFromList(tracks, index, { manual: true });
      });
      card.addEventListener('keydown', (event) => {
        if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault(); playFromList(tracks, index, { manual: true });
        }
      });
    });
  }

  function renderRows(container, tracks, options = {}) {
    if (!tracks.length) { container.innerHTML = options.empty || ''; return; }
    container.innerHTML = tracks.map((track, index) => {
      const active = state.activeTrack && state.activeTrack.id === track.id && state.activeTrack.source === track.source;
      const second = options.local ? (track.fileType || 'LOCAL FILE') : track.artist;
      const historyEntry = options.history ? persistent.history.find(item => trackKey(item) === trackKey(track)) : null;
      const historyMeta = historyEntry ? `${historyEntry.playCount || 1} play${(historyEntry.playCount || 1) === 1 ? '' : 's'} · ${formatHistoryDate(historyEntry.playedAt)}` : '';
      const playlistOptions = persistent.playlists.length
        ? persistent.playlists.map(list => `<button type="button" data-add-playlist-id="${escapeHtml(list.id)}">${escapeHtml(list.name)}</button>`).join('')
        : '<span class="track-menu-note">Create a playlist first</span>';
      return `<div class="result-row ${active ? 'playing' : ''}" data-row-index="${index}" role="button" tabindex="0" aria-label="Play ${escapeHtml(track.title)}">
        <div class="result-track"><div class="result-art">${artworkMarkup(track, 'result-art-fallback')}</div><div class="result-main"><strong>${active ? '<span class="row-play">♫</span>' : ''}${escapeHtml(track.title)}</strong><span>${escapeHtml(options.local ? track.fileName : track.artist)}</span>${historyMeta ? `<small class="history-meta">${escapeHtml(historyMeta)}</small>` : ''}</div></div>
        <div class="result-artist">${escapeHtml(second)}</div>
        <div class="result-duration"><span>${formatTime(track.duration)}</span>${options.local ? `<button class="row-delete" type="button" data-delete-local="${index}" aria-label="Delete ${escapeHtml(track.title)}" title="Remove from library">×</button>` : ''}<button class="row-download" type="button" data-download-row="${index}" aria-label="Download ${escapeHtml(track.title)}" title="${track.source === 'local' ? 'Download local file' : track.downloadable ? (track.originalAvailable ? 'Download original audio' : 'Download available audio') : 'Artist has not enabled downloads'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 18v2h16v-2"/></svg></button><div class="row-menu-wrap"><button class="row-more" type="button" data-row-more="${index}" aria-label="More actions for ${escapeHtml(track.title)}" title="More actions">···</button><div class="track-action-menu" data-row-menu="${index}" hidden><button type="button" data-track-action="play-next">Play next</button><button type="button" data-track-action="enqueue">Add to queue</button><div class="track-menu-divider"></div><span class="track-menu-label">ADD TO PLAYLIST</span>${playlistOptions}<button type="button" data-create-from-menu>Create playlist…</button>${options.playlistId ? `<div class="track-menu-divider"></div><button type="button" data-playlist-move="-1">Move up in playlist</button><button type="button" data-playlist-move="1">Move down in playlist</button><button type="button" data-track-action="remove-playlist">Remove from this playlist</button>` : ''}${track.source !== 'local' && track.downloadable ? `<div class="track-menu-divider"></div><button type="button" data-track-action="save-offline">Save offline</button>` : ''}</div></div></div>
      </div>`;
    }).join('');

    $$('[data-delete-local]', container).forEach(button => button.addEventListener('click', async event => {
      event.stopPropagation(); const track = tracks[Number(button.dataset.deleteLocal)];
      if (!track || !confirm(`Remove “${track.title}” from your library?`)) return;
      try { await localFileRequest('readwrite', store => store.delete(track.id)); } catch (_) {}
      state.localTracks = state.localTracks.filter(item => item.id !== track.id);
      if (track.objectUrl) { URL.revokeObjectURL(track.objectUrl); state.objectUrls.delete(track.objectUrl); }
      if (state.activeTrack?.id === track.id && state.activeTrack?.source === 'local') {
        state.decks[state.activeDeck].audio.pause(); state.activeTrack = null; state.isPlaying = false;
        state.decks[state.activeDeck].audio.removeAttribute('src'); state.decks[state.activeDeck].audio.load();
        els.nowTitle.textContent = 'Nothing playing'; els.nowArtist.textContent = '';
        els.queueTrackTitle.textContent = 'Nothing playing yet'; els.queueTrackArtist.textContent = 'Choose a track to begin';
      }
      persistent.favorites = persistent.favorites.filter(item => !(item.source === 'local' && item.id === track.id));
      persistent.history = persistent.history.filter(item => !(item.source === 'local' && item.id === track.id));
      state.savedTracks = new Set(persistent.favorites.map(item => `${item.source}:${item.id}`));
      persistent.playlists.forEach(list => { list.tracks = list.tracks.filter(item => !(item.source === 'local' && item.id === track.id)); });
      state.queue = state.queue.filter(item => !(item.source === 'local' && item.id === track.id));
      state.lastSourceList = state.lastSourceList.filter(item => !(item.source === 'local' && item.id === track.id));
      if (state.activeTrack) state.lastSourceIndex = state.lastSourceList.findIndex(item => trackKey(item) === trackKey(state.activeTrack));
      saveCollection(); renderLocalLibrary(); renderCollectionTab(); renderRecentlyPlayed(); saveAppState(); toast('Removed from your library.');
    }));
    $$('[data-download-row]', container).forEach(button => button.addEventListener('click', event => { event.stopPropagation(); downloadTrack(tracks[Number(button.dataset.downloadRow)]); }));
    $$('.row-more', container).forEach(button => button.addEventListener('click', event => {
      event.stopPropagation();
      const menu = button.parentElement.querySelector('.track-action-menu');
      $$('[data-row-menu]', container).forEach(other => { if (other !== menu) other.hidden = true; });
      menu.hidden = !menu.hidden;
    }));
    $$('[data-add-playlist-id]', container).forEach(button => button.addEventListener('click', event => {
      event.stopPropagation(); const row = button.closest('.result-row'); const track = tracks[Number(row.dataset.rowIndex)];
      addTrackToPlaylist(track, button.dataset.addPlaylistId); button.closest('.track-action-menu').hidden = true;
    }));
    $$('[data-create-from-menu]', container).forEach(button => button.addEventListener('click', event => { event.stopPropagation(); const row = button.closest('.result-row'); const track = tracks[Number(row.dataset.rowIndex)]; openPlaylistModal(null, [track]); }));
    $$('[data-playlist-move]', container).forEach(button => button.addEventListener('click', event => {
      event.stopPropagation(); const row = button.closest('.result-row'); movePlaylistTrack(options.playlistId, Number(row.dataset.rowIndex), Number(button.dataset.playlistMove));
    }));
    $$('[data-track-action]', container).forEach(button => button.addEventListener('click', async event => {
      event.stopPropagation(); const row = button.closest('.result-row'); const track = tracks[Number(row.dataset.rowIndex)];
      const action = button.dataset.trackAction;
      if (action === 'play-next') playNextTrack(track);
      else if (action === 'enqueue') enqueueTrack(track);
      else if (action === 'remove-playlist' && options.playlistId) removeTrackFromPlaylist(track, options.playlistId);
      else if (action === 'save-offline') await saveTrackOffline(track);
      button.closest('.track-action-menu').hidden = true;
    }));
    $$('.result-row', container).forEach(row => {
      const index = Number(row.dataset.rowIndex);
      row.addEventListener('click', event => {
        if (event.target.closest('.row-actions') || event.target.closest('.row-download') || event.target.closest('.row-delete') || event.target.closest('.row-menu-wrap')) return;
        playFromList(tracks, index, { manual: true });
      });
      row.addEventListener('keydown', event => {
        if (event.target !== row) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); playFromList(tracks, index, { manual: true }); }
      });
    });
  }

  function downloadTrack(track) {
    if (!track) return;
    if (track.source === 'local') {
      if (!track.objectUrl) return toast('This local file is not available in browser storage.');
      const localAnchor = document.createElement('a');
      localAnchor.href = track.objectUrl;
      localAnchor.download = (track.fileName || `${track.title}.${(track.fileType || 'audio').toLowerCase()}`).replace(/[\\/:*?"<>|]/g, '').slice(0, 180);
      document.body.appendChild(localAnchor);
      localAnchor.click();
      localAnchor.remove();
      return;
    }
    if (!track.downloadable) {
      toast('Downloads are not enabled for this track by its artist.');
      return;
    }

    // Audius provides the artist's original file when full-track download is
    // enabled and an original upload is available; otherwise it serves its MP3.
    const originalName = (track.originalFilename || '').split(/[\\/]/).pop();
    const suggestedName = originalName || (track.originalAvailable ? '' : `${track.title} - ${track.artist}.mp3`);
    const filename = suggestedName.replace(/[\\/:*?"<>|]/g, '').slice(0, 180);
    const url = new URL(`${state.apiBase || API_BASES[0]}/tracks/${encodeURIComponent(track.id)}/download`);
    url.searchParams.set('app_name', APP_NAME);
    if (track.originalAvailable) url.searchParams.set('original', 'true');
    if (filename) url.searchParams.set('filename', filename);
    const anchor = document.createElement('a');
    anchor.href = url.toString();
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.download = filename || `${track.title} - ${track.artist}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    toast(track.originalAvailable ? 'Requesting the artist’s original audio file.' : 'Requesting the highest-quality download available for this track.');
  }

  function downloadEndpoint(track) {
    const originalName = (track.originalFilename || '').split(/[\\/]/).pop();
    const filename = (originalName || (track.originalAvailable ? '' : `${track.title} - ${track.artist}.mp3`)).replace(/[\/:*?"<>|]/g, '').slice(0, 180);
    const url = new URL(`${state.apiBase || API_BASES[0]}/tracks/${encodeURIComponent(track.id)}/download`);
    url.searchParams.set('app_name', APP_NAME);
    if (track.originalAvailable) url.searchParams.set('original', 'true');
    if (filename) url.searchParams.set('filename', filename);
    return { url: url.toString(), filename };
  }

  async function saveTrackOffline(track) {
    if (!track || track.source === 'local') return toast('This track is already stored on this device.');
    if (!track.downloadable) return toast('Offline saving is not enabled by the artist for this track.');
    if (state.localTracks.some(item => item.offlineFrom === track.id)) return toast('This track is already saved offline.');
    try {
      toast('Saving the artist-enabled audio file…');
      const { url, filename } = downloadEndpoint(track);
      const response = await fetch(url, { method: 'GET', mode: 'cors', cache: 'no-store' });
      if (!response.ok) throw new Error(response.status === 403 ? 'The artist has restricted this download.' : `Download failed (${response.status}).`);
      const blob = await response.blob();
      if (!blob.size) throw new Error('The music service returned an empty audio file.');
      if (!libraryDB) await openLibraryDB();
      await requestPersistentBrowserStorage();
      const filenameExtension = /\.([a-z0-9]{2,6})$/i.exec(filename)?.[1];
      const mimeExtensions = { 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aiff': 'aiff', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/opus': 'opus' };
      const ext = (filenameExtension || mimeExtensions[(blob.type || '').toLowerCase()] || 'audio').toUpperCase();
      const id = `offline-${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
      const fileName = filename || `${track.title} - ${track.artist}.${ext.toLowerCase()}`;
      const meta = { ...serialTrack(track), id, title: track.title, artist: track.artist, duration: track.duration, fileName, fileType: ext, codec: blob.type || '', bitrate: 0, sampleRate: 0, bitDepth: 0, artwork: track.artwork, fileSize: blob.size, offlineFrom: track.id };
      await localFileRequest('readwrite', store => store.put({ id, meta, blob }));
      const objectUrl = URL.createObjectURL(blob); state.objectUrls.add(objectUrl);
      state.localTracks.push(normaliseTrack({ ...meta, objectUrl }, 'local'));
      renderLocalLibrary(); renderCollectionTab();
      toast('Saved for offline listening.');
    } catch (error) {
      toast(error?.message || 'Could not save this track offline.');
    }
  }

  function qualityDescription(track) {
    if (!track) return { source: 'No active track', format: '—', bitrate: '—', sampleRate: '—', bitDepth: '—', download: 'Not available' };
    const local = track.source === 'local';
    const offlineCopy = local ? track : state.localTracks.find(item => item.offlineFrom === track.id);
    const stored = Boolean(offlineCopy);
    const type = (offlineCopy?.fileType || track.fileType || '').toUpperCase();
    const source = stored ? 'Stored on this device' : local ? 'Stored on this device' : 'Audius stream';
    const format = stored ? (type || 'Audio file') : (track.codec || 'MP3 stream');
    // Do not reuse stream metadata for an offline download: the artist's
    // original file can have different technical properties from its stream.
    const bitrateValue = stored ? offlineCopy.bitrate : track.bitrate;
    const sampleRateValue = stored ? offlineCopy.sampleRate : track.sampleRate;
    const bitDepthValue = stored ? offlineCopy.bitDepth : track.bitDepth;
    const bitrate = bitrateValue ? `${Math.round(bitrateValue / (bitrateValue > 10000 ? 1000 : 1))} kbps` : 'Not reported';
    const sampleRate = sampleRateValue ? `${(sampleRateValue > 1000 ? sampleRateValue / 1000 : sampleRateValue).toFixed(1)} kHz` : 'Not reported';
    const bitDepth = bitDepthValue ? `${bitDepthValue}-bit` : 'Not reported';
    const download = stored ? `Saved offline${type ? ` · ${type}` : ''}` : local ? 'Original local file' : track.originalAvailable ? 'Artist original available' : track.downloadable ? 'Artist-enabled download available' : 'Artist has not enabled downloads';
    return { source, format, bitrate, sampleRate, bitDepth, download };
  }

  function renderQualityDetails(track) {
    const details = qualityDescription(track);
    $('#qualityDetails').innerHTML = `
      <div class="quality-track"><span class="quality-track-art">${track ? artworkMarkup(track) : 'V'}</span><div><strong>${escapeHtml(track?.title || 'Nothing playing')}</strong><span>${escapeHtml(track?.artist || 'Choose a track to view source details')}</span></div></div>
      <div class="quality-spec-grid"><div><span>SOURCE</span><strong>${escapeHtml(details.source)}</strong></div><div><span>FORMAT</span><strong>${escapeHtml(details.format)}</strong></div><div><span>BITRATE</span><strong>${escapeHtml(details.bitrate)}</strong></div><div><span>SAMPLE RATE</span><strong>${escapeHtml(details.sampleRate)}</strong></div><div><span>BIT DEPTH</span><strong>${escapeHtml(details.bitDepth)}</strong></div></div>
      <div class="quality-download-status"><span>DOWNLOAD</span><strong>${escapeHtml(details.download)}</strong></div>
      <p class="quality-disclaimer">Veya shows technical details only when the source provides them. Device output also depends on your browser, operating system and audio hardware.</p>`;
    const downloadable = Boolean(track && track.source !== 'local' && track.downloadable);
    $('#qualityDownload').disabled = !track || (track.source !== 'local' && !downloadable);
    $('#qualitySaveOffline').hidden = !track || track.source === 'local' || !downloadable || state.localTracks.some(item => item.offlineFrom === track.id);
    $('#qualityDownload').textContent = track?.source === 'local' ? 'Download local file' : 'Download best available';
  }

  function extractInspectionMetadata(payload) {
    const values = { codec: '', bitrate: 0, sampleRate: 0, bitDepth: 0 };
    const seen = new Set();
    const pending = [payload];
    while (pending.length && seen.size < 160) {
      const item = pending.shift();
      if (!item || typeof item !== 'object' || seen.has(item)) continue;
      seen.add(item);
      if (Array.isArray(item)) { pending.push(...item); continue; }
      const codec = item.codec || item.format || item.mime_type || item.mimeType || item.audio_format;
      if (!values.codec && typeof codec === 'string' && codec.length < 80) values.codec = codec;
      const bitrate = Number(item.bitrate ?? item.bit_rate ?? item.bit_rate_bps ?? item.audio_bitrate);
      if (!values.bitrate && Number.isFinite(bitrate) && bitrate > 0) values.bitrate = bitrate;
      const sampleRate = Number(item.sample_rate ?? item.sampleRate ?? item.audio_sample_rate);
      if (!values.sampleRate && Number.isFinite(sampleRate) && sampleRate > 0) values.sampleRate = sampleRate;
      const bitDepth = Number(item.bit_depth ?? item.bitDepth ?? item.bits_per_sample);
      if (!values.bitDepth && Number.isFinite(bitDepth) && bitDepth > 0) values.bitDepth = bitDepth;
      for (const [key, value] of Object.entries(item)) {
        if (value && typeof value === 'object' && /audio|file|stream|download|metadata|inspect|data|track|source|format/i.test(key)) pending.push(value);
      }
    }
    return values;
  }

  async function openQualityModal() {
    const track = state.activeTrack;
    renderQualityDetails(track);
    els.qualityModal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (!track || track.source === 'local' || (track.bitrate && track.sampleRate && track.codec)) return;
    try {
      const inspection = await apiFetch(`/tracks/${encodeURIComponent(track.id)}/inspect`);
      const metadata = extractInspectionMetadata(inspection);
      if (state.activeTrack && trackKey(state.activeTrack) === trackKey(track)) {
        if (!track.codec && metadata.codec) track.codec = metadata.codec;
        if (!track.bitrate && metadata.bitrate) track.bitrate = metadata.bitrate;
        if (!track.sampleRate && metadata.sampleRate) track.sampleRate = metadata.sampleRate;
        if (!track.bitDepth && metadata.bitDepth) track.bitDepth = metadata.bitDepth;
        if (!els.qualityModal.hidden) renderQualityDetails(track);
        saveAppState();
      }
    } catch (_) {
      // The catalogue may not expose inspection data for every track.
    }
  }

  function closeQualityModal() { els.qualityModal.hidden = true; document.body.style.overflow = ''; }

  async function loadTrending() {
    try {
      const params = new URLSearchParams({ time: 'week', limit: '8' });
      const data = await apiFetch(`/tracks/trending?${params.toString()}`);
      const tracks = extractTrackArray(data).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable).slice(0, 8);
      if (!tracks.length) throw new Error('No trending tracks are available right now.');
      renderTrackCards(els.trendingGrid, tracks);
      loadPopularArtists();
      loadPopularAlbums();
    } catch (_) {
      els.trendingGrid.innerHTML = `<div class="loading-card"><span>Music discovery is taking a break.</span><button class="text-button" id="retryTrending" type="button">Try again ↗</button></div>`;
      $('#retryTrending')?.addEventListener('click', loadTrending);
    }
  }

  /* Audio graph: per-deck EQ and stereo pan, shared volume, gentle leveling and peak guard. */
  async function setupAudioGraph() {
    if (state.graphReady) {
      if (state.audioContext?.state === 'suspended') await state.audioContext.resume();
      return true;
    }
    if (state.graphFailed) return false;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) { state.graphFailed = true; return false; }
    try {
      state.graphPending = true;
      const context = new AudioContextClass();
      // Resume before capturing media elements. If a browser rejects audio
      // activation, native <audio> playback remains completely untouched.
      await context.resume();
      const master = context.createGain();
      const normalizer = context.createDynamicsCompressor();
      const limiter = context.createDynamicsCompressor();
      master.gain.value = state.muted ? 0 : state.volume;
      normalizer.threshold.value = -21;
      normalizer.knee.value = 15;
      normalizer.ratio.value = state.normalizerEnabled ? 2.8 : 1;
      normalizer.attack.value = 0.008;
      normalizer.release.value = 0.24;
      limiter.threshold.value = -2;
      limiter.knee.value = 2;
      limiter.ratio.value = 14;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      master.connect(normalizer);
      normalizer.connect(limiter);
      limiter.connect(context.destination);

      state.decks.forEach((deck, deckIndex) => {
        deck.source = context.createMediaElementSource(deck.audio);
        deck.filters = EQ_FREQUENCIES.map((frequency, index) => {
          const filter = context.createBiquadFilter();
          filter.frequency.value = frequency;
          filter.Q.value = 1;
          filter.type = index === 0 ? 'lowshelf' : index === 9 ? 'highshelf' : 'peaking';
          filter.gain.value = state.eqEnabled ? state.eqValues[index] : 0;
          return filter;
        });
        deck.gain = context.createGain();
        deck.gain.gain.value = state.deckLevels[deckIndex];
        deck.panner = context.createStereoPanner ? context.createStereoPanner() : null;
        // Media-element volume must remain unity once its signal is routed
        // through Web Audio; master and deck gains now control loudness.
        deck.audio.volume = 1;
        let node = deck.source;
        deck.filters.forEach((filter) => { node.connect(filter); node = filter; });
        node.connect(deck.gain);
        if (deck.panner) {
          deck.gain.connect(deck.panner);
          deck.panner.connect(master);
        } else {
          deck.gain.connect(master);
        }
      });

      state.audioContext = context;
      state.masterGain = master;
      state.normalizer = normalizer;
      state.limiter = limiter;
      state.graphReady = true;
      state.graphPending = false;
      applyMasterVolume();
      applyNormalizer();
      applyEqualizer();
      if (state.spatialEnabled && !state.decks.every((deck) => deck.panner)) {
        state.spatialEnabled = false;
        syncStudioControls();
        toast('8D stereo movement is not supported by this browser.');
      } else if (state.spatialEnabled) {
        startSpatialMotion();
      }
      return true;
    } catch (error) {
      state.graphFailed = true;
      state.graphReady = false;
      state.graphPending = false;
      // Do not leave effect switches lit when the browser cannot run the graph.
      state.spatialEnabled = false;
      state.normalizerEnabled = false;
      state.eqEnabled = false;
      syncStudioControls();
      saveAudioSettings();
      console.warn('Veya audio processing could not be initialised; falling back to native playback.', error);
      if (!state.graphFailureMessageShown) {
        state.graphFailureMessageShown = true;
        toast('Audio effects are unavailable here. Basic playback will still work.');
      }
      return false;
    }
  }

  function setDeckGain(deckIndex, value) {
    const safeValue = Math.max(0, Math.min(1, value));
    state.deckLevels[deckIndex] = safeValue;
    const deck = state.decks[deckIndex];
    if (state.graphReady && deck.gain) {
      deck.audio.volume = 1;
      const now = state.audioContext.currentTime;
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setTargetAtTime(safeValue, now, 0.012);
    } else {
      deck.audio.volume = safeValue * (state.muted ? 0 : state.volume);
    }
  }

  function applyMasterVolume() {
    if (state.graphReady && state.masterGain) {
      state.decks.forEach((deck) => { deck.audio.volume = 1; });
      const now = state.audioContext.currentTime;
      state.masterGain.gain.cancelScheduledValues(now);
      state.masterGain.gain.setTargetAtTime(state.muted ? 0 : state.volume, now, 0.018);
    } else {
      state.decks.forEach((deck, index) => { deck.audio.volume = state.deckLevels[index] * (state.muted ? 0 : state.volume); });
    }
    els.volumeSlider.value = Math.round(state.volume * 100);
    els.muteButton.setAttribute('aria-label', state.muted ? 'Unmute' : 'Mute');
    els.muteButton.title = state.muted ? 'Unmute' : 'Mute';
    const iconPath = state.muted
      ? '<path d="M4 10v4h4l5 4V6l-5 4H4ZM17 9l5 6m0-6-5 6"/>'
      : '<path d="M4 10v4h4l5 4V6l-5 4H4ZM17 9a5 5 0 0 1 0 6m2.5-9a9 9 0 0 1 0 12"/>';
    els.muteButton.querySelector('svg').innerHTML = iconPath;
  }

  function applyNormalizer() {
    if (!state.normalizer) return;
    const now = state.audioContext.currentTime;
    state.normalizer.ratio.setTargetAtTime(state.normalizerEnabled ? 2.8 : 1, now, 0.025);
    state.normalizer.threshold.setTargetAtTime(state.normalizerEnabled ? -21 : 0, now, 0.025);
    state.normalizer.knee.setTargetAtTime(state.normalizerEnabled ? 15 : 0, now, 0.025);
  }

  function applyEqualizer() {
    state.decks.forEach((deck) => {
      deck.filters.forEach((filter, index) => {
        const value = state.eqEnabled ? state.eqValues[index] : 0;
        if (state.audioContext) filter.gain.setTargetAtTime(value, state.audioContext.currentTime, 0.025);
      });
    });
  }

  function clearSleepTimerState() {
    clearTimeout(state.sleepTimerId);
    state.sleepTimerId = null;
    state.sleepTimerDeadline = 0;
    state.sleepTimerMinutes = 0;
    safeRemove('veya_sleep_timer_deadline');
    $('#sleepTimer').value = '0';
    $('#sleepTimerStatus').hidden = true;
    saveAudioSettings();
  }

  function scheduleSleepTimer(deadline) {
    clearTimeout(state.sleepTimerId);
    state.sleepTimerDeadline = deadline;
    const remaining = Math.max(0, deadline - Date.now());
    if (!remaining) { checkSleepTimer(); return; }
    const finishAt = new Date(deadline).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('#sleepTimerStatus').textContent = `Playback pauses at ${finishAt}.`;
    $('#sleepTimerStatus').hidden = false;
    state.sleepTimerId = setTimeout(() => {
      if (Date.now() >= state.sleepTimerDeadline) {
        pausePlayback();
        clearSleepTimerState();
        toast('Sleep timer finished. Playback paused.');
      }
    }, Math.min(remaining, 2147480000));
    safeSet('veya_sleep_timer_deadline', String(deadline));
  }

  function checkSleepTimer() {
    if (!state.sleepTimerDeadline) return;
    if (Date.now() >= state.sleepTimerDeadline) {
      pausePlayback(); clearSleepTimerState(); toast('Sleep timer finished. Playback paused.');
    } else if (!state.sleepTimerId) scheduleSleepTimer(state.sleepTimerDeadline);
  }

  function setSleepTimer(minutes) {
    state.sleepTimerMinutes = Math.max(0, Number(minutes) || 0);
    if (!state.sleepTimerMinutes) { clearSleepTimerState(); toast('Sleep timer off.'); return; }
    scheduleSleepTimer(Date.now() + state.sleepTimerMinutes * 60 * 1000);
    saveAudioSettings();
    toast(`Playback will pause in ${state.sleepTimerMinutes} minutes.`);
  }

  function restoreSleepTimer() {
    const deadline = Number(safeGet('veya_sleep_timer_deadline', '0')) || 0;
    if (!deadline) return;
    if (deadline <= Date.now()) { state.sleepTimerDeadline = deadline; checkSleepTimer(); return; }
    state.sleepTimerMinutes = Math.ceil((deadline - Date.now()) / 60000);
    $('#sleepTimer').value = String([15, 30, 45, 60, 90].find(value => value >= state.sleepTimerMinutes) || 90);
    scheduleSleepTimer(deadline);
  }

  function saveAudioSettings() {
    safeSet('veya_audio_settings', JSON.stringify({
      crossfade: state.crossfade,
      fadeSeconds: state.fadeSeconds,
      spatialEnabled: state.spatialEnabled,
      normalizerEnabled: state.normalizerEnabled,
      eqEnabled: state.eqEnabled,
      eqPreset: state.eqPreset,
      eqValues: state.eqValues,
      volume: state.volume,
      muted: state.muted,
      sleepTimerMinutes: state.sleepTimerMinutes,
      streamingPreference: state.streamingPreference
    }));
  }

  function startSpatialMotion() {
    if (!state.spatialEnabled || !state.graphReady || !state.isPlaying || state.spatialFrame) return;
    const start = performance.now();
    const animate = (now) => {
      state.spatialFrame = 0;
      if (!state.spatialEnabled || !state.graphReady || !state.isPlaying) return;
      const phase = ((now - start) / 8500) * Math.PI * 2;
      const pan = Math.sin(phase) * 0.88;
      const contextTime = state.audioContext.currentTime;
      state.decks.forEach((deck) => {
        if (deck.panner) deck.panner.pan.setValueAtTime(pan, contextTime);
      });
      state.spatialFrame = requestAnimationFrame(animate);
    };
    state.spatialFrame = requestAnimationFrame(animate);
  }

  function stopSpatialMotion() {
    if (state.spatialFrame) cancelAnimationFrame(state.spatialFrame);
    state.spatialFrame = 0;
    if (state.graphReady) {
      state.decks.forEach((deck) => {
        if (deck.panner) deck.panner.pan.setTargetAtTime(0, state.audioContext.currentTime, 0.25);
      });
    }
  }

  function getTrackSources(track) {
    if (track.source === 'local') return track.objectUrl ? [track.objectUrl] : [];

    // A catalogue track with a saved offline copy should use that local file
    // first. This keeps favourites, history, playlists and restored queues
    // playable without a network connection after an offline save.
    const offlineCopy = state.localTracks.find(item => item.offlineFrom === track.id && item.objectUrl);
    if (offlineCopy?.objectUrl) return [offlineCopy.objectUrl];

    const candidates = [];
    if (track.streamUrl) candidates.push(track.streamUrl);
    const bases = [state.apiBase, ...API_BASES].filter(Boolean);
    [...new Set(bases)].forEach((base) => {
      const url = new URL(`${base}/tracks/${encodeURIComponent(track.id)}/stream`);
      url.searchParams.set('app_name', APP_NAME);
      candidates.push(url.toString());
    });
    return [...new Set(candidates)];
  }

  async function resolveDirectStreamUrls(track) {
    if (!track || track.source === 'local') return [];
    const resolved = [];
    const bases = [...new Set([state.apiBase, ...API_BASES].filter(Boolean))];

    // Audius can return the final CDN URL as JSON. Try this only after the
    // regular HTMLAudio stream endpoints fail, so the normal Play action stays
    // immediate and does not wait on an extra API request.
    for (const base of bases) {
      try {
        const url = new URL(`${base}/tracks/${encodeURIComponent(track.id)}/stream`);
        url.searchParams.set('no_redirect', 'true');
        url.searchParams.set('app_name', APP_NAME);
        const response = await fetch(url.toString(), { method: 'GET', mode: 'cors', cache: 'no-store' });
        if (!response.ok) continue;
        const payload = await response.json();
        const candidate = typeof payload?.data === 'string' ? payload.data
          : payload?.data?.url || payload?.data?.stream_url || payload?.stream_url || '';
        if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) resolved.push(candidate);
      } catch (_) {
        // The standard redirecting stream endpoint remains the primary path.
      }
    }
    return [...new Set(resolved)];
  }

  function audioProcessingRequested() {
    return Boolean(state.spatialEnabled || state.normalizerEnabled || state.eqEnabled);
  }

  function waitUntilPlayable(audio, timeout = 19000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        audio.removeEventListener('canplay', onReady);
        audio.removeEventListener('error', onError);
        clearTimeout(timer);
      };
      const finish = (fn, value) => { if (settled) return; settled = true; cleanup(); fn(value); };
      const onReady = () => finish(resolve);
      const onError = () => {
        const code = audio.error?.code;
        const reason = code === 2 ? 'The network interrupted the audio stream.'
          : code === 3 ? 'The audio file could not be decoded.'
          : code === 4 ? 'This track format or stream is not supported.'
          : 'The audio stream could not be loaded.';
        finish(reject, new Error(reason));
      };
      const timer = setTimeout(() => finish(reject, new Error('The audio stream took too long to respond.')), timeout);
      audio.addEventListener('canplay', onReady, { once: true });
      audio.addEventListener('error', onError, { once: true });
      if (audio.readyState >= 3) onReady();
    });
  }

  async function ensureAudioGraphActive() {
    if (state.graphReady) {
      if (state.audioContext?.state === 'suspended') await state.audioContext.resume();
      return true;
    }
    if (state.graphFailed) return false;

    const activeAudio = state.decks[state.activeDeck].audio;
    const source = activeAudio.currentSrc || activeAudio.src;
    const position = Number(activeAudio.currentTime) || 0;
    const wasPlaying = state.isPlaying;
    if (wasPlaying) activeAudio.pause();

    // CORS must be enabled before the stream is fetched and before the source node
    // is attached. Local object URLs do not need cross-origin mode.
    if (state.activeTrack?.source !== 'local') {
      state.decks.forEach((deck) => { deck.audio.crossOrigin = 'anonymous'; });
    }

    const ready = await setupAudioGraph();
    if (!ready) {
      state.decks.forEach((deck) => deck.audio.removeAttribute('crossorigin'));
      if (source && state.activeTrack) {
        activeAudio.src = source;
        activeAudio.load();
        try {
          await waitUntilPlayable(activeAudio, 18000);
          if (position > 0 && Number.isFinite(activeAudio.duration)) activeAudio.currentTime = Math.min(position, Math.max(0, activeAudio.duration - 0.1));
          if (wasPlaying) await activeAudio.play();
        } catch (_) { /* Keep the processing failure separate from playback recovery. */ }
      }
      return false;
    }

    if (source && state.activeTrack) {
      activeAudio.src = source;
      activeAudio.load();
      try {
        await waitUntilPlayable(activeAudio, 18000);
        if (position > 0 && Number.isFinite(activeAudio.duration)) {
          activeAudio.currentTime = Math.min(position, Math.max(0, activeAudio.duration - 0.1));
        }
        if (wasPlaying) await activeAudio.play();
      } catch (_) {
        toast('Audio processing is ready. This track will use it when you play it again.');
      }
    }
    return true;
  }

  async function loadAndPlayOnDeck(deck, track, token) {
    const sources = getTrackSources(track);
    if (!sources.length) throw new Error('There is no playable audio source for this track.');
    let lastError = null;
    const attempted = new Set();

    const trySource = async (source) => {
      if (token !== state.fadeToken) throw new DOMException('Playback superseded', 'AbortError');
      if (attempted.has(source)) return false;
      attempted.add(source);
      const audio = deck.audio;
      audio.preload = state.streamingPreference === 'data' ? 'metadata' : 'auto';
      audio.pause();
      audio.removeAttribute('src');
      audio.load();

      // Ordinary playback deliberately stays outside Web Audio. This avoids
      // CORS-tainted media-element sources muting the entire player.
      if (state.graphReady || state.graphPending) audio.crossOrigin = 'anonymous';
      else audio.removeAttribute('crossorigin');

      audio.src = source;
      audio.load();

      try {
        const readyPromise = waitUntilPlayable(audio, 18000);
        const playPromise = audio.play();
        await Promise.all([readyPromise, playPromise]);
        if (token !== state.fadeToken) {
          audio.pause();
          throw new DOMException('Playback superseded', 'AbortError');
        }
        return true;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        if (error?.name === 'NotAllowedError') {
          throw new Error('Your browser blocked playback. Press Play once more to allow audio.');
        }
        lastError = error;
        audio.pause();
        return false;
      }
    };

    for (const source of sources) {
      if (await trySource(source)) return source;
    }

    // Some networks handle the final CDN URL more reliably than the API's
    // redirect. Resolve it as a second-chance path before giving up.
    if (track.source !== 'local') {
      const directUrls = await resolveDirectStreamUrls(track);
      for (const source of directUrls) {
        if (await trySource(source)) return source;
      }
    }

    throw new Error(lastError?.message || 'This track could not be played from the available music servers. Check your connection and try another track.');
  }

  function animateCrossfade(fromIndex, toIndex, seconds, token) {
    return new Promise((resolve) => {
      const from = state.decks[fromIndex];
      const to = state.decks[toIndex];
      if (!seconds || seconds <= 0) {
        from.audio.pause(); from.audio.currentTime = 0; setDeckGain(fromIndex, 0); setDeckGain(toIndex, 1); resolve(); return;
      }
      const started = performance.now();
      const duration = seconds * 1000;
      const frame = (now) => {
        if (token !== state.fadeToken) { resolve(); return; }
        const amount = Math.min(1, (now - started) / duration);
        const angle = amount * Math.PI * .5;
        setDeckGain(fromIndex, Math.cos(angle));
        setDeckGain(toIndex, Math.sin(angle));
        if (amount < 1) requestAnimationFrame(frame);
        else {
          from.audio.pause();
          try { from.audio.currentTime = 0; } catch (_) { /* A stream may not have seeked yet. */ }
          setDeckGain(fromIndex, 0);
          setDeckGain(toIndex, 1);
          resolve();
        }
      };
      requestAnimationFrame(frame);
    });
  }

  async function startTrack(track, sourceList = [], sourceIndex = -1, options = {}) {
    if (!track) return;
    const token = ++state.fadeToken;
    const manual = options.manual !== false;
    const oldIndex = state.activeDeck;
    const newIndex = state.activeTrack ? 1 - oldIndex : oldIndex;
    const nextDeck = state.decks[newIndex];
    const oldTrack = state.activeTrack;
    const shouldFade = Boolean(!manual && options.crossfade && oldTrack && state.isPlaying && state.crossfade && state.fadeSeconds > 0);
    state.userStartedAudio = true;

    // A deliberate selection cuts the outgoing track before the new one starts.
    // Automatic queue transitions alone use the crossfade path.
    if (!shouldFade) {
      state.decks.forEach((deck, index) => {
        deck.audio.pause();
        setDeckGain(index, 0);
      });
      state.isPlaying = false;
      stopSpatialMotion();
      updatePlayerState();
    }

    try {
      let graphPromise = Promise.resolve(false);
      if (audioProcessingRequested() && !state.graphReady) {
        // The source is assigned after this synchronous graph setup begins, so
        // the media element is in CORS mode before its first network request.
        state.decks.forEach((deck) => { deck.audio.crossOrigin = 'anonymous'; });
        graphPromise = setupAudioGraph();
      } else if (state.graphReady && state.audioContext?.state === 'suspended') {
        graphPromise = state.audioContext.resume().then(() => true);
      }

      setDeckGain(newIndex, shouldFade ? 0 : 1);
      const playbackPromise = loadAndPlayOnDeck(nextDeck, track, token);
      const graphReady = await graphPromise;
      await playbackPromise;
      if (token !== state.fadeToken) { nextDeck.audio.pause(); return; }

      // The deck is now confirmed playable; only now publish it as the active track.
      state.activeDeck = newIndex;
      state.activeTrack = track;
      state.restorePosition = 0;
      state.autoFadeKey = '';
      state.isPlaying = true;
      state.lastSourceList = sourceList.length ? sourceList.slice() : [track];
      state.lastSourceIndex = sourceIndex;
      updateNowPlaying();
      updatePlayerState();
      recordHistory(track);
      if (!$('#lyricsModal').hidden) loadLyricsForTrack(track);

      if (state.spatialEnabled && graphReady) startSpatialMotion();
      if (audioProcessingRequested() && !graphReady) {
        state.spatialEnabled = false;
        state.normalizerEnabled = false;
        state.eqEnabled = false;
        syncStudioControls();
        saveAudioSettings();
        toast('Audio effects are unavailable here. Standard playback is active.');
      }

      if (shouldFade) await animateCrossfade(oldIndex, newIndex, state.fadeSeconds, token);
      if (token !== state.fadeToken) return;
      setDeckGain(newIndex, 1);
      state.decks.forEach((deck, index) => {
        if (index !== newIndex) { deck.audio.pause(); setDeckGain(index, 0); }
      });
      updateQueueAfterStart(track);
      saveAppState();
      if (track.source === 'local' && !track.duration) {
        const duration = nextDeck.audio.duration;
        if (Number.isFinite(duration)) { track.duration = duration; renderLocalLibrary(); }
      }
    } catch (error) {
      if (token !== state.fadeToken) return;
      nextDeck.audio.pause();
      setDeckGain(newIndex, 0);
      if (shouldFade && !state.decks[oldIndex].audio.paused) {
        // A failed incoming stream must not interrupt the track already playing.
        setDeckGain(oldIndex, 1);
        state.isPlaying = true;
      } else {
        state.isPlaying = false;
        stopSpatialMotion();
      }
      updatePlayerState();
      if (error?.name !== 'AbortError') toast(error?.message || 'Unable to play this track.');
    }
  }

  function playFromList(list, index, options = { manual: true }) {
    if (!Array.isArray(list) || !list[index]) return;
    const track = list[index];
    if (state.activeTrack && state.activeTrack.id === track.id && state.activeTrack.source === track.source) {
      if (state.isPlaying) pausePlayback(); else resumePlayback();
      return;
    }
    state.queue = list.slice();
    state.lastSourceList = list.slice();
    state.lastSourceIndex = index;
    renderQueue();
    saveAppState();
    startTrack(track, list, index, { manual: options.manual !== false, crossfade: false });
  }

  function updateNowPlaying() {
    if (state.activeTrack) { const key = `${state.activeTrack.source}:${state.activeTrack.id}`; els.saveTrack.classList.toggle('saved', state.savedTracks.has(key)); els.saveTrack.textContent = state.savedTracks.has(key) ? '♥' : '♡'; }
    const track = state.activeTrack;
    if (!track) return;
    els.nowTitle.textContent = track.title;
    els.nowArtist.textContent = track.artist;
    els.queueTrackTitle.textContent = track.title;
    els.queueTrackArtist.textContent = track.artist;
    els.nowArt.innerHTML = artworkMarkup(track);
    els.queueNowArt.innerHTML = artworkMarkup(track);
    els.nowArt.classList.remove('placeholder-art');
    els.queueStateDot.classList.toggle('on', state.isPlaying);
    const offlineCopy = track.source === 'local' ? track : state.localTracks.find(item => item.offlineFrom === track.id);
    const fileType = (offlineCopy?.fileType || track.fileType || '').toUpperCase();
    const isLosslessFormat = Boolean(offlineCopy) && /^(FLAC|ALAC)$/.test(fileType);
    const label = offlineCopy ? `OFFLINE · ${fileType || 'AUDIO'}` : track.source === 'local' ? 'LOCAL AUDIO' : track.originalAvailable ? 'ORIGINAL AVAILABLE' : 'STREAM SOURCE';
    els.qualityChip.classList.toggle('lossless', isLosslessFormat);
    els.qualityChip.querySelector('span:last-child').textContent = label;
    els.qualityChip.title = 'View available source and format information';
    updateMediaSession(track);
    syncMobilePlayer();
    if (state.currentView === 'search' && state.searchTab === 'tracks' && state.committedResults.length) renderRows(els.searchResults, state.committedResults);
    renderLocalLibrary();
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    try {
      if ('MediaMetadata' in window) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.source === 'local' ? 'Local files' : 'Audius',
          artwork: track.artwork ? [{ src: track.artwork, sizes: '480x480', type: 'image/jpeg' }] : []
        });
      }
      navigator.mediaSession.setActionHandler('play', resumePlayback);
      navigator.mediaSession.setActionHandler('pause', pausePlayback);
      navigator.mediaSession.setActionHandler('previoustrack', previousTrack);
      navigator.mediaSession.setActionHandler('nexttrack', nextTrack);
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        const audio = state.decks[state.activeDeck].audio;
        if (details.seekTime != null && Number.isFinite(audio.duration)) audio.currentTime = details.seekTime;
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => { const audio = state.decks[state.activeDeck].audio; audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10)); });
      navigator.mediaSession.setActionHandler('seekforward', (details) => { const audio = state.decks[state.activeDeck].audio; if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + (details.seekOffset || 10)); });
      navigator.mediaSession.setActionHandler('stop', pausePlayback);
    } catch (_) { /* Media Session support varies by browser. */ }
  }

  function updateMediaPosition(audio) {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(audio?.duration) || audio.duration <= 0 || !Number.isFinite(audio.currentTime)) return;
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, audio.duration) }); } catch (_) { /* Not all browsers expose position state consistently. */ }
  }

  function updatePlayerState() {
    els.playButton.classList.toggle('is-playing', state.isPlaying);
    els.playButton.querySelector('.play-symbol').innerHTML = state.isPlaying
      ? '<path d="M7.5 5.5v13M16.5 5.5v13"/>'
      : '<path d="m8 5 11 7-11 7V5Z"/>';
    els.playButton.querySelector('.play-symbol').style.fill = state.isPlaying ? 'none' : 'currentColor';
    els.playButton.querySelector('.play-symbol').style.stroke = state.isPlaying ? 'currentColor' : 'none';
    els.playButton.title = state.isPlaying ? 'Pause' : 'Play';
    els.playButton.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Play');
    els.queueStateDot.classList.toggle('on', state.isPlaying);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused';
    if (state.isPlaying && state.spatialEnabled) startSpatialMotion();
    if (!state.isPlaying) stopSpatialMotion();
    syncMobilePlayer();
  }

  async function resumePlayback() {
    if (!state.activeTrack) {
      const list = state.queue.length ? state.queue : state.committedResults;
      if (list.length) playFromList(list, 0, { manual: true });
      else { openView('search'); els.searchInput.focus(); toast('Search for a track to start listening.'); }
      return;
    }
    const deck = state.decks[state.activeDeck];
    if (deck.audio.error || (!deck.audio.currentSrc && !deck.audio.src)) {
      const list = state.lastSourceList.length ? state.lastSourceList : state.queue;
      const index = list.findIndex(track => track.id === state.activeTrack.id && track.source === state.activeTrack.source);
      startTrack(state.activeTrack, list, Math.max(0, index), { manual: true, crossfade: false });
      return;
    }
    try {
      if (state.audioContext?.state === 'suspended') await state.audioContext.resume();
      setDeckGain(state.activeDeck, 1);
      await deck.audio.play();
      state.isPlaying = true;
      updatePlayerState();
      saveAppState();
    } catch (_) { toast('Tap play again to resume audio.'); }
  }

  function pausePlayback() {
    state.decks.forEach((deck) => deck.audio.pause());
    state.isPlaying = false;
    state.fadeToken += 1;
    state.decks.forEach((_, index) => setDeckGain(index, index === state.activeDeck ? 1 : 0));
    updatePlayerState();
    saveAppState();
  }

  function togglePlayback() {
    if (state.isPlaying) pausePlayback(); else resumePlayback();
  }

  function getNextIndex(list, currentIndex) {
    if (!list?.length) return -1;
    let next = currentIndex + 1;
    if (state.shuffle && list.length > 1) {
      do { next = Math.floor(Math.random() * list.length); } while (next === currentIndex);
    }
    if (next >= list.length) return state.repeat === 'all' ? 0 : -1;
    return next;
  }

  function nextTrack() {
    if (!state.queue.length) {
      const source = state.lastSourceList.length ? state.lastSourceList : [];
      if (!source.length) return;
      state.queue = source.slice();
      if (state.activeTrack && !state.queue.some(item => trackKey(item) === trackKey(state.activeTrack))) state.queue.unshift(state.activeTrack);
    }
    let currentIndex = state.queue.findIndex(item => state.activeTrack && trackKey(item) === trackKey(state.activeTrack));
    if (currentIndex < 0) currentIndex = -1;
    const nextIndex = getNextIndex(state.queue, currentIndex);
    if (nextIndex < 0) { pausePlayback(); return; }
    startTrack(state.queue[nextIndex], state.queue, nextIndex, { manual: false, crossfade: true });
  }

  function enqueueTrack(track, notify = true) {
    if (!track) return;
    if (state.activeTrack && !state.queue.some(item => trackKey(item) === trackKey(state.activeTrack))) state.queue.unshift(state.activeTrack);
    if (state.queue.some(item => trackKey(item) === trackKey(track))) {
      if (notify) toast('That track is already in the queue.');
      return;
    }
    state.queue.push(track);
    renderQueue(); saveAppState();
    if (notify) toast('Added to queue.');
  }

  function playNextTrack(track) {
    if (!track) return;
    if (state.activeTrack && !state.queue.some(item => trackKey(item) === trackKey(state.activeTrack))) state.queue.unshift(state.activeTrack);
    state.queue = state.queue.filter((item, index) => index === 0 || trackKey(item) !== trackKey(track));
    const activeIndex = state.activeTrack ? state.queue.findIndex(item => trackKey(item) === trackKey(state.activeTrack)) : -1;
    state.queue.splice(activeIndex + 1, 0, track);
    renderQueue(); saveAppState(); toast('Added to play next.');
  }

  function removeQueueItem(index) {
    if (index < 0 || index >= state.queue.length) return;
    if (state.activeTrack && trackKey(state.queue[index]) === trackKey(state.activeTrack)) return toast('The current track cannot be removed from the queue.');
    state.queue.splice(index, 1); renderQueue(); saveAppState();
  }

  function moveQueueItem(index, direction) {
    const activeIndex = state.activeTrack ? state.queue.findIndex(item => trackKey(item) === trackKey(state.activeTrack)) : -1;
    const target = index + direction;
    if (index <= activeIndex || target <= activeIndex || target < 0 || target >= state.queue.length) return;
    [state.queue[index], state.queue[target]] = [state.queue[target], state.queue[index]];
    renderQueue(); saveAppState();
  }

  function previousTrack() {
    const deck = state.decks[state.activeDeck];
    if (deck.audio.currentTime > 4) { deck.audio.currentTime = 0; return; }
    const list = state.lastSourceList.length ? state.lastSourceList : state.queue;
    if (!list.length) return;
    let previous = state.lastSourceIndex - 1;
    if (previous < 0) previous = state.repeat === 'all' ? list.length - 1 : 0;
    startTrack(list[previous], list, previous, { manual: false, crossfade: true });
  }

  function updateQueueAfterStart(track) {
    const index = state.queue.findIndex((item) => item.id === track.id && item.source === track.source);
    if (index > 0) state.queue = [...state.queue.slice(index), ...state.queue.slice(0, index)];
    else if (index < 0) state.queue = [track, ...state.queue];
    renderQueue();
    saveAppState();
  }

  function renderQueue() {
    const active = state.activeTrack;
    let activeIndex = active ? state.queue.findIndex(track => trackKey(track) === trackKey(active)) : -1;
    const startIndex = activeIndex >= 0 ? activeIndex + 1 : 0;
    const upcoming = state.queue.slice(startIndex).map((track, index) => ({ track, index: startIndex + index }));
    els.queueCount.textContent = `${upcoming.length} TRACK${upcoming.length === 1 ? '' : 'S'}`;
    if (!upcoming.length) {
      els.queueList.innerHTML = '<div class="queue-empty"><span class="queue-empty-mark">⌁</span><span>Your queue is quiet.<br>Choose a track to fill it.</span></div>';
      return;
    }
    els.queueList.innerHTML = upcoming.map(({ track, index }, position) => `
      <div class="queue-row" data-queue-index="${index}" role="group" aria-label="${escapeHtml(track.title)}">
        <span class="queue-row-number">${String(position + 1).padStart(2, '0')}</span>
        <button class="queue-row-main" data-queue-play="${index}" type="button"><span class="queue-row-art">${artworkMarkup(track)}</span><span class="queue-row-copy"><strong>${escapeHtml(track.title)}</strong><span>${escapeHtml(track.artist)}</span></span></button>
        <span class="queue-row-time">${formatTime(track.duration)}</span>
        <span class="queue-row-actions"><button type="button" data-queue-move="-1" aria-label="Move up" title="Move up">↑</button><button type="button" data-queue-move="1" aria-label="Move down" title="Move down">↓</button><button type="button" data-queue-remove aria-label="Remove from queue" title="Remove">×</button></span>
      </div>`).join('');
    $$('[data-queue-play]', els.queueList).forEach(button => button.addEventListener('click', () => {
      const index = Number(button.dataset.queuePlay);
      const track = state.queue[index];
      if (track) startTrack(track, state.queue, index, { manual: true, crossfade: false });
    }));
    $$('[data-queue-move]', els.queueList).forEach(button => button.addEventListener('click', event => {
      event.stopPropagation(); moveQueueItem(Number(button.closest('.queue-row').dataset.queueIndex), Number(button.dataset.queueMove));
    }));
    $$('[data-queue-remove]', els.queueList).forEach(button => button.addEventListener('click', event => {
      event.stopPropagation(); removeQueueItem(Number(button.closest('.queue-row').dataset.queueIndex));
    }));
  }

  function openQueueDrawer() {
    state.queueDrawerOpen = true;
    els.queueBackdrop.hidden = false;
    els.queuePanel.classList.add('mobile-open');
    document.body.classList.add('queue-open');
  }

  function closeQueueDrawer() {
    state.queueDrawerOpen = false;
    els.queueBackdrop.hidden = true;
    els.queuePanel.classList.remove('mobile-open');
    document.body.classList.remove('queue-open');
  }


  function openLibraryDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('Persistent browser storage is unavailable.'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('localFiles')) db.createObjectStore('localFiles', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('playlistCovers')) db.createObjectStore('playlistCovers', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        libraryDB = request.result;
        libraryDB.onversionchange = () => { libraryDB.close(); libraryDB = null; };
        resolve(libraryDB);
      };
      request.onerror = () => reject(request.error || new Error('Could not open your library.'));
      request.onblocked = () => reject(new Error('Close other Veya tabs to finish updating local storage.'));
    });
  }
  function localFileRequest(mode, action, storeName = 'localFiles') {
    return new Promise((resolve, reject) => {
      if (!libraryDB) return reject(new Error('Library storage is not ready.'));
      const tx = libraryDB.transaction(storeName, mode);
      const req = action(tx.objectStore(storeName));
      let result;
      req.onsuccess = () => { result = req.result; };
      req.onerror = () => reject(req.error || new Error('Library storage failed.'));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('Library storage failed.'));
      tx.onabort = () => reject(tx.error || new Error('Library storage transaction was aborted.'));
    });
  }
  const saveCollection = () => {
    safeSet('veya_favorites_v1', JSON.stringify(persistent.favorites));
    safeSet('veya_playlists_v1', JSON.stringify(persistent.playlists));
    safeSet('veya_history_v1', JSON.stringify(persistent.history));
    saveAppState();
  };
  function serialTrack(track) {
    return {
      id: track.id, title: track.title, artist: track.artist, album: track.album || '', duration: track.duration,
      artwork: track.artwork, source: track.source, permalink: track.permalink, genre: track.genre,
      fileName: track.fileName, fileType: track.fileType, fileSize: track.fileSize || 0, offlineFrom: track.offlineFrom || '', streamable: track.streamable !== false,
      downloadable: track.downloadable === true, originalAvailable: track.originalAvailable === true,
      originalFilename: track.originalFilename || '', license: track.license || '', streamUrl: track.streamUrl || '',
      bitrate: track.bitrate || 0, sampleRate: track.sampleRate || 0, bitDepth: track.bitDepth || 0, codec: track.codec || ''
    };
  }
  function saveAppState() {
    if (state.restoringAppState) return;
    try {
      const audio = state.decks?.[state.activeDeck]?.audio;
      const snapshot = {
        version: 2,
        currentView: state.currentView,
        libraryTab: state.libraryTab,
        historySort: state.historySort,
        shuffle: state.shuffle,
        repeat: state.repeat,
        searchQuery: els.searchInput.value || '',
        committedQuery: state.committedQuery || '',
        committedResults: state.committedResults.slice(0, 40).map(serialTrack),
        committedArtists: state.searchCatalog.artists.slice(0, 30).map(artist => ({ id: artist.id, name: artist.name, handle: artist.handle, picture: artist.picture, cover: artist.cover, bio: artist.bio, trackCount: artist.trackCount, albumCount: artist.albumCount, verified: artist.verified })),
        committedAlbums: state.searchCatalog.albums.slice(0, 30).map(album => ({ id: album.id, title: album.title, artwork: album.artwork, artist: album.artist, artistId: album.artistId, trackCount: album.trackCount, releaseDate: album.releaseDate, description: album.description })),
        searchTab: state.searchTab,
        detailEntity: state.detailEntity,
        openPlaylistId: state.openPlaylistId,
        queue: state.queue.slice(0, 100).map(serialTrack),
        lastSourceList: state.lastSourceList.slice(0, 100).map(serialTrack),
        lastSourceIndex: state.lastSourceIndex,
        activeTrack: state.activeTrack ? serialTrack(state.activeTrack) : null,
        playbackTime: state.activeTrack ? (audio?.readyState >= 1 && Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : state.restorePosition) : 0,
        savedAt: Date.now()
      };
      safeSet('veya_app_state_v1', JSON.stringify(snapshot));
      state.lastAppStateSave = Date.now();
    } catch (error) {
      console.debug('Could not save Veya app state:', error);
    }
  }

  function restoreTrackList(savedTracks) {
    if (!Array.isArray(savedTracks)) return [];
    return savedTracks.map((saved) => {
      if (!saved || !saved.id) return null;
      if (saved.source === 'local') return state.localTracks.find((track) => track.id === saved.id) || null;
      return normaliseTrack(saved, saved.source || 'online');
    }).filter(Boolean);
  }

  function restoreAppState() {
    const snapshot = readJSON('veya_app_state_v1', null);
    if (!snapshot || ![1, 2].includes(snapshot.version)) return;
    state.shuffle = snapshot.shuffle === true;
    state.repeat = ['off', 'all', 'one'].includes(snapshot.repeat) ? snapshot.repeat : 'off';
    state.libraryTab = ['local', 'favorites', 'playlists', 'history'].includes(snapshot.libraryTab) ? snapshot.libraryTab : 'local';
    state.historySort = snapshot.historySort === 'most' ? 'most' : 'recent';
    state.currentView = ['home', 'search', 'detail', 'library'].includes(snapshot.currentView) ? snapshot.currentView : 'home';
    state.committedQuery = typeof snapshot.committedQuery === 'string' ? snapshot.committedQuery : '';
    state.committedResults = restoreTrackList(snapshot.committedResults);
    state.searchCatalog = { tracks: state.committedResults, artists: Array.isArray(snapshot.committedArtists) ? snapshot.committedArtists.map(normaliseArtist).filter(Boolean) : [], albums: Array.isArray(snapshot.committedAlbums) ? snapshot.committedAlbums.map(normaliseAlbum).filter(Boolean) : [] };
    state.searchTab = ['tracks', 'artists', 'albums'].includes(snapshot.searchTab) ? snapshot.searchTab : 'tracks';
    state.detailEntity = snapshot.detailEntity && ['artist', 'album'].includes(snapshot.detailEntity.type) ? snapshot.detailEntity : null;
    state.openPlaylistId = typeof snapshot.openPlaylistId === 'string' ? snapshot.openPlaylistId : null;
    state.queue = restoreTrackList(snapshot.queue);
    state.lastSourceList = restoreTrackList(snapshot.lastSourceList);
    state.lastSourceIndex = Number.isInteger(snapshot.lastSourceIndex) ? snapshot.lastSourceIndex : -1;
    state.activeTrack = snapshot.activeTrack ? restoreTrackList([snapshot.activeTrack])[0] || null : null;
    state.restorePosition = Number.isFinite(snapshot.playbackTime) ? Math.max(0, snapshot.playbackTime) : 0;
    state.isPlaying = false; // Browsers require a user gesture before audio can resume.

    els.searchInput.value = typeof snapshot.searchQuery === 'string' ? snapshot.searchQuery : state.committedQuery;
    els.searchInput.closest('.search-box').classList.toggle('has-value', Boolean(els.searchInput.value));
    els.shuffleButton.classList.toggle('active', state.shuffle);
    els.shuffleButton.title = state.shuffle ? 'Shuffle on' : 'Shuffle off';
    els.repeatButton.classList.toggle('active', state.repeat !== 'off');
    els.repeatButton.title = `Repeat ${state.repeat}`;
    els.repeatButton.setAttribute('aria-label', `Repeat ${state.repeat}`);

    if (state.activeTrack) {
      if (!state.queue.some((track) => track.id === state.activeTrack.id && track.source === state.activeTrack.source)) {
        state.queue.unshift(state.activeTrack);
      }
      if (!state.lastSourceList.length) state.lastSourceList = state.queue.slice();
      let restoredIndex = state.lastSourceList.findIndex((track) => track.id === state.activeTrack.id && track.source === state.activeTrack.source);
      if (restoredIndex < 0) {
        state.lastSourceList.unshift(state.activeTrack);
        restoredIndex = 0;
      }
      if (state.lastSourceIndex < 0 || state.lastSourceIndex >= state.lastSourceList.length) state.lastSourceIndex = restoredIndex;
      state.activeDeck = 0;
      const audio = state.decks[0].audio;
      const source = getTrackSources(state.activeTrack)[0];
      if (source) {
        state.restoringAppState = true;
        audio.preload = 'metadata';
        audio.addEventListener('loadedmetadata', () => {
          if (state.activeTrack?.id !== snapshot.activeTrack.id || state.activeTrack?.source !== snapshot.activeTrack.source) {
            state.restoringAppState = false;
            saveAppState();
            return;
          }
          const duration = audio.duration;
          if (state.restorePosition > 0 && Number.isFinite(duration) && duration > 0) {
            audio.currentTime = Math.min(state.restorePosition, Math.max(0, duration - 0.25));
          }
          state.restorePosition = audio.currentTime;
          state.restoringAppState = false;
          els.currentTime.textContent = formatTime(audio.currentTime);
          els.totalTime.textContent = formatTime(duration);
          if (Number.isFinite(duration) && duration > 0) {
            const progress = Math.round((audio.currentTime / duration) * 1000);
            els.progressSlider.value = progress;
            els.progressSlider.style.setProperty('--range-progress', `${progress / 10}%`);
          }
          saveAppState();
        }, { once: true });
        const finishRestoreOnAbort = () => { state.restoringAppState = false; saveAppState(); };
        audio.addEventListener('error', finishRestoreOnAbort, { once: true });
        audio.addEventListener('abort', finishRestoreOnAbort, { once: true });
        audio.src = source;
        audio.load();
      }
      updateNowPlaying();
    }

    openView(state.currentView);
    renderQueue();
    if (state.currentView === 'search' && state.committedQuery) {
      showCommittedSearch(state.searchCatalog, state.committedQuery);
    }
    if (state.currentView === 'library') renderCollectionTab();
    if (state.currentView === 'detail' && state.detailEntity) {
      if (state.detailEntity.type === 'artist') openArtistProfile(state.detailEntity);
      else openAlbumPage(state.detailEntity);
    }
    updatePlayerState();
    if (!state.restoringAppState) saveAppState();
  }

  async function requestPersistentBrowserStorage() {
    try {
      if (!navigator.storage?.persist || !navigator.storage?.persisted) return false;
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    } catch (_) { return false; }
  }

  function readAudioDuration(blob) {
    return new Promise((resolve) => {
      const audio = new Audio();
      const objectUrl = URL.createObjectURL(blob);
      let settled = false;
      const finish = (duration = 0) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(objectUrl);
        resolve(Number.isFinite(duration) && duration > 0 ? duration : 0);
      };
      const timeout = setTimeout(() => finish(0), 15000);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish(0);
      audio.src = objectUrl;
      audio.load();
    });
  }

  async function hydrateLocalDurations(tracks = state.localTracks) {
    const pending = tracks.filter(track => !Number.isFinite(track.duration) || track.duration <= 0);
    if (!pending.length || !libraryDB) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const track = pending[cursor++];
        try {
          const record = await localFileRequest('readonly', store => store.get(track.id));
          if (!record?.blob) continue;
          const duration = await readAudioDuration(record.blob);
          if (!duration) continue;
          track.duration = duration;
          record.meta = { ...record.meta, duration };
          await localFileRequest('readwrite', store => store.put(record));
        } catch (error) { console.debug('Could not read audio duration:', track.fileName, error); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    renderLocalLibrary();
    if (state.libraryTab !== 'local') renderCollectionTab();
  }

  async function initialiseLibrary() {
    const savedFavorites = readJSON('veya_favorites_v1', []);
    const savedPlaylists = readJSON('veya_playlists_v1', []);
    const savedHistory = readJSON('veya_history_v1', []);
    persistent.favorites = Array.isArray(savedFavorites) ? savedFavorites.filter(item => item && item.id) : [];
    persistent.playlists = Array.isArray(savedPlaylists) ? savedPlaylists.filter(list => list && list.id && Array.isArray(list.tracks)) : [];
    persistent.history = Array.isArray(savedHistory) ? savedHistory.filter(item => item && item.id).slice(0, 100) : [];
    state.savedTracks = new Set(persistent.favorites.map(t => `${t.source}:${t.id}`));
    try {
      await openLibraryDB();
      requestPersistentBrowserStorage();
      const records = await localFileRequest('readonly', store => store.getAll());
      state.localTracks = (records || []).map(record => {
        const url = URL.createObjectURL(record.blob); state.objectUrls.add(url);
        return normaliseTrack({ ...record.meta, id: record.id, objectUrl: url }, 'local');
      });
      const coverRecords = await localFileRequest('readonly', store => store.getAll(), 'playlistCovers');
      (coverRecords || []).forEach(record => {
        if (!record?.id || !record.blob) return;
        state.playlistCoverUrls.set(record.id, URL.createObjectURL(record.blob));
      });
    } catch (error) { console.warn('Veya persistent library:', error); toast('Persistent local library is unavailable in this browser.'); }
    restoreAppState();
    renderLocalLibrary();
    renderCollectionTab();
    hydrateLocalDurations();
  }
  function historyTracks(sort = 'recent') {
    const entries = persistent.history.slice();
    if (sort === 'most') entries.sort((a, b) => (b.playCount || 0) - (a.playCount || 0) || (b.playedAt || 0) - (a.playedAt || 0));
    else entries.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0));
    return entries.map(item => {
      if (item.source === 'local') return state.localTracks.find(track => track.id === item.id) || null;
      return normaliseTrack(item, item.source || 'online');
    }).filter(Boolean);
  }

  function formatHistoryDate(timestamp) {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 'Previously played';
    const elapsed = Math.max(0, Date.now() - timestamp);
    if (elapsed < 60000) return 'Just now';
    if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)}m ago`;
    if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)}h ago`;
    if (elapsed < 172800000) return 'Yesterday';
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(timestamp));
  }

  function renderRecentlyPlayed() {
    const shelf = $('#recentShelf');
    if (!shelf) return;
    const tracks = historyTracks('recent').slice(0, 6);
    shelf.hidden = tracks.length === 0;
    if (tracks.length) renderTrackCards($('#recentGrid'), tracks);
  }

  function recordHistory(track) {
    if (!track?.id) return;
    const key = trackKey(track);
    const previous = persistent.history.find(item => trackKey(item) === key);
    persistent.history = persistent.history.filter(item => trackKey(item) !== key);
    persistent.history.unshift({ ...serialTrack(track), playedAt: Date.now(), playCount: (previous?.playCount || 0) + 1 });
    persistent.history = persistent.history.slice(0, 100);
    saveCollection();
    renderRecentlyPlayed();
    if (state.currentView === 'library' && state.libraryTab === 'history') renderCollectionTab();
  }

  function renderPlaylistDetail(list) {
    state.openPlaylistId = list?.id || null;
    saveAppState();
    const target = $('#openedPlaylist');
    if (!target || !list) return;
    const tracks = list.tracks.map(item => item.source === 'local'
      ? state.localTracks.find(local => local.id === item.id)
      : normaliseTrack(item, item.source || 'online')).filter(Boolean);
    const customCover = list.coverId ? state.playlistCoverUrls.get(list.coverId) : '';
    const cover = customCover || tracks.find(track => track.artwork)?.artwork;
    target.innerHTML = `
      <div class="playlist-detail-head">
        <div class="playlist-detail-art">${cover ? `<img src="${escapeHtml(cover)}" alt="">` : '<span>♫</span>'}<button class="playlist-cover-change" id="changePlaylistCover" type="button" aria-label="Change playlist cover" title="Change artwork">✎</button></div>
        <div class="playlist-detail-copy"><span class="detail-kicker">PLAYLIST</span><h2>${escapeHtml(list.name)}</h2><span>${tracks.length} tracks</span></div>
      </div>
      <div class="playlist-toolbar">
        <button class="primary-button" id="playPlaylist">▶ Play</button>
        <button class="secondary-button" id="queuePlaylist">Add all to queue</button>
        <button class="secondary-button" id="renamePlaylist">Rename</button>
        <button class="secondary-button" id="duplicatePlaylist">Duplicate</button>
        <button class="text-button" id="deletePlaylist">Delete</button>
      </div>
      <div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div>
      <div class="results-list" id="playlistRows"></div>`;
    renderRows($('#playlistRows'), tracks, { playlistId: list.id, empty: '<div class="empty-state"><strong>This playlist is empty.</strong><span>Add tracks from any music list using the track menu.</span></div>' });
    $('#changePlaylistCover').onclick = () => { state.coverEditingPlaylistId = list.id; $('#playlistCoverPicker').click(); };
    $('#playPlaylist').onclick = () => { if (tracks.length) playFromList(tracks, 0, { manual: true }); };
    $('#queuePlaylist').onclick = () => { tracks.forEach(track => enqueueTrack(track, false)); toast(`Added ${tracks.length} tracks to the queue.`); };
    $('#renamePlaylist').onclick = () => openPlaylistModal(list.id);
    $('#duplicatePlaylist').onclick = () => {
      persistent.playlists.unshift({ id: `pl-${Date.now()}`, name: `${list.name} copy`.slice(0, 60), coverId: list.coverId || '', tracks: list.tracks.map(item => ({ ...item })) });
      saveCollection(); renderCollectionTab(); toast('Playlist duplicated.');
    };
    $('#deletePlaylist').onclick = async () => {
      if (confirm(`Delete “${list.name}”?`)) {
        const oldCoverId = list.coverId;
        persistent.playlists = persistent.playlists.filter(item => item.id !== list.id);
        state.openPlaylistId = null;
        saveCollection();
        if (oldCoverId && !persistent.playlists.some(item => item.coverId === oldCoverId)) await removePlaylistCover(oldCoverId);
        renderCollectionTab(); toast('Playlist deleted.');
      }
    };
  }

  function renderCollectionTab() {
    const panel = $('#playlistPanel');
    const localResults = $('#localResults');
    const localToolbar = $('#localToolbar');
    const tab = state.libraryTab;
    $$('.library-tab').forEach(button => button.classList.toggle('active', button.dataset.libraryTab === tab));
    if (tab === 'local') {
      localResults.hidden = false; localToolbar.hidden = !state.localTracks.length; panel.hidden = true;
      renderLocalLibrary(); return;
    }
    localResults.hidden = true; localToolbar.hidden = true; panel.hidden = false;
    if (tab === 'favorites') {
      panel.innerHTML = `<div class="collection-heading"><h2>Favourites</h2><span>${persistent.favorites.length} tracks</span></div><div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div><div class="results-list" id="favoritesRows"></div>`;
      const tracks = persistent.favorites.map(t => t.source === 'local' ? state.localTracks.find(local => local.id === t.id) : normaliseTrack(t, t.source || 'online')).filter(Boolean);
      renderRows($('#favoritesRows'), tracks, { empty: '<div class="empty-state"><strong>No favourites yet.</strong><span>Save tracks with the heart button while listening.</span></div>' });
    } else if (tab === 'history') {
      panel.innerHTML = `<div class="collection-heading history-heading"><h2>Listening history</h2><div class="history-tools"><select class="history-sort" id="historySort" aria-label="Sort listening history"><option value="recent">Recently played</option><option value="most">Most played</option></select><button class="text-button" id="clearHistory">Clear history</button></div></div><div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div><div class="results-list" id="historyRows"></div>`;
      $('#historySort').value = state.historySort;
      $('#historySort').onchange = () => { state.historySort = $('#historySort').value === 'most' ? 'most' : 'recent'; saveAppState(); renderCollectionTab(); };
      renderRows($('#historyRows'), historyTracks(state.historySort), { history: true, empty: '<div class="empty-state"><strong>No listening history yet.</strong><span>Tracks you play will appear here.</span></div>' });
      $('#clearHistory').onclick = () => { if (confirm('Clear your listening history?')) { persistent.history = []; saveCollection(); renderCollectionTab(); renderRecentlyPlayed(); } };
    } else {
      panel.innerHTML = `<div class="collection-heading"><h2>Playlists</h2><span>${persistent.playlists.length} playlists</span></div><div class="playlist-grid">${persistent.playlists.map((list, i) => {
        const custom = list.coverId ? state.playlistCoverUrls.get(list.coverId) : '';
        const first = custom || list.tracks.map(item => item.artwork).find(Boolean);
        return `<button class="playlist-card" data-open-playlist="${i}" type="button"><span class="playlist-card-art">${first ? `<img src="${escapeHtml(first)}" alt="">` : '<span>♫</span>'}</span><strong>${escapeHtml(list.name)}</strong><small>${list.tracks.length} tracks</small></button>`;
      }).join('') || '<div class="empty-state"><strong>Your playlists start here.</strong><span>Create a playlist to organise your music.</span></div>'}</div><div id="openedPlaylist"></div>`;
      $$('[data-open-playlist]', panel).forEach(button => button.addEventListener('click', () => {
        const list = persistent.playlists[Number(button.dataset.openPlaylist)];
        renderPlaylistDetail(list);
      }));
      if (state.openPlaylistId) {
        const list = persistent.playlists.find(item => item.id === state.openPlaylistId);
        if (list) renderPlaylistDetail(list);
      }
    }
  }

  async function removePlaylistCover(coverId) {
    if (!coverId) return;
    try { if (libraryDB) await localFileRequest('readwrite', store => store.delete(coverId), 'playlistCovers'); } catch (_) {}
    const url = state.playlistCoverUrls.get(coverId);
    if (url) URL.revokeObjectURL(url);
    state.playlistCoverUrls.delete(coverId);
  }

  async function savePlaylistCover(file) {
    const list = persistent.playlists.find(item => item.id === state.coverEditingPlaylistId);
    state.coverEditingPlaylistId = null;
    if (!list || !file) return;
    if (!file.type.startsWith('image/')) return toast('Choose an image file for the playlist cover.');
    if (file.size > 12 * 1024 * 1024) return toast('Choose an image smaller than 12 MB.');
    try {
      if (!libraryDB) await openLibraryDB();
      const coverId = `pl-cover-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await localFileRequest('readwrite', store => store.put({ id: coverId, blob: file, type: file.type }), 'playlistCovers');
      const oldCoverId = list.coverId;
      state.playlistCoverUrls.set(coverId, URL.createObjectURL(file));
      list.coverId = coverId;
      saveCollection();
      if (oldCoverId && !persistent.playlists.some(item => item !== list && item.coverId === oldCoverId)) await removePlaylistCover(oldCoverId);
      renderCollectionTab();
      toast('Playlist artwork saved on this device.');
    } catch (error) { toast(error?.message || 'Could not save playlist artwork.'); }
  }

  function addTrackToPlaylist(track, playlistId) {
    const list = persistent.playlists.find(item => item.id === playlistId);
    if (!list || !track) return;
    if (list.tracks.some(item => trackKey(item) === trackKey(track))) return toast('That track is already in this playlist.');
    list.tracks.push(serialTrack(track));
    saveCollection();
    if (state.libraryTab === 'playlists') renderCollectionTab();
    toast(`Added to ${list.name}.`);
  }

  function removeTrackFromPlaylist(track, playlistId) {
    const list = persistent.playlists.find(item => item.id === playlistId);
    if (!list) return;
    list.tracks = list.tracks.filter(item => trackKey(item) !== trackKey(track));
    saveCollection(); renderCollectionTab();
    toast('Removed from playlist.');
  }

  function movePlaylistTrack(playlistId, index, direction) {
    const list = persistent.playlists.find(item => item.id === playlistId);
    if (!list) return;
    const target = index + direction;
    if (target < 0 || target >= list.tracks.length) return;
    [list.tracks[index], list.tracks[target]] = [list.tracks[target], list.tracks[index]];
    saveCollection(); renderCollectionTab();
  }

  function openPlaylistModal(playlistId = null, tracks = null) {
    state.editingPlaylistId = playlistId;
    state.pendingPlaylistTracks = Array.isArray(tracks) ? tracks.map(serialTrack) : null;
    const existing = persistent.playlists.find(item => item.id === playlistId);
    $('#playlistModalTitle').textContent = existing ? 'Rename playlist' : 'New playlist';
    $('#playlistNameInput').value = existing?.name || '';
    els.playlistModal.hidden = false;
    document.body.style.overflow = 'hidden';
    $('#playlistNameInput').focus();
  }

  function closePlaylistModal() {
    els.playlistModal.hidden = true;
    document.body.style.overflow = '';
    state.editingPlaylistId = null;
    state.pendingPlaylistTracks = null;
  }

  function toggleFavorite(track) {
    const key = `${track.source}:${track.id}`; const index = persistent.favorites.findIndex(t => `${t.source}:${t.id}` === key);
    if (index >= 0) persistent.favorites.splice(index, 1); else persistent.favorites.unshift(serialTrack(track));
    state.savedTracks = new Set(persistent.favorites.map(t => `${t.source}:${t.id}`)); saveCollection();
    els.saveTrack.classList.toggle('saved', index < 0); els.saveTrack.textContent = index < 0 ? '♥' : '♡';
    renderCollectionTab();
    saveAppState(); toast(index < 0 ? 'Added to favourites.' : 'Removed from favourites.');
  }

  /* Local audio files */
  function openFilePicker() { els.filePicker.click(); }

  function inferFileInfo(file) {
    const ext = (file.name.split('.').pop() || '').toUpperCase();
    const title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.name;
    return { title, artist: 'Local file', ext };
  }

  async function addLocalFiles(fileList) {
    const files = [...(fileList || [])].filter(file => file.type.startsWith('audio/') || /\.(flac|wav|aiff|aif|alac|m4a|mp3|ogg|opus)$/i.test(file.name));
    if (!files.length) { toast('No supported audio files selected.'); return; }
    let added = 0;
    for (const file of files) {
      const info = inferFileInfo(file); const id = `local-${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
      try {
        if (!libraryDB) await openLibraryDB();
        const meta = { id, title: info.title, artist: 'Local file', duration: 0, fileName: file.name, fileType: info.ext, artwork: '' };
        await localFileRequest('readwrite', store => store.put({ id, meta, blob: file }));
        const objectUrl = URL.createObjectURL(file); state.objectUrls.add(objectUrl);
        state.localTracks.push(normaliseTrack({ ...meta, objectUrl }, 'local')); added++;
      } catch (error) { console.error(error); toast(`Could not save ${file.name}. Check available browser storage.`); }
    }
    renderLocalLibrary(); renderCollectionTab(); openView('library');
    hydrateLocalDurations(state.localTracks.filter(track => track.duration <= 0));
    toast(`${added} file${added === 1 ? '' : 's'} saved to your library.`);
  }

  function renderLocalLibrary() {
    state.localTracks.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) || (a.fileName || '').localeCompare(b.fileName || '', undefined, { sensitivity: 'base', numeric: true }));
    els.localCount.textContent = `${state.localTracks.length} TRACK${state.localTracks.length === 1 ? '' : 'S'}`;
    els.localToolbar.hidden = !state.localTracks.length;
    renderRows(els.localResults, state.localTracks, {
      local: true,
      empty: `<div class="empty-state"><div class="empty-disc">♫</div><strong>Your library is waiting.</strong><span>Add a few favourites from your device to get started.</span><button class="text-button" id="emptyAddFiles" type="button">Choose audio files <span>↗</span></button></div>`
    });
    $('#emptyAddFiles')?.addEventListener('click', openFilePicker);
  }

  /* Audio studio UI */
  function updateRangeProgress(input, min, max) {
    const value = Number(input.value);
    const percent = ((value - min) / (max - min)) * 100;
    input.style.setProperty('--range-progress', `${Math.max(0, Math.min(100, percent))}%`);
  }

  function syncCrossfadeSettings() {
    els.crossfadeSwitch.classList.toggle('is-on', state.crossfade);
    els.crossfadeSwitch.setAttribute('aria-checked', String(state.crossfade));
    els.crossfadeRange.value = state.fadeSeconds;
    updateRangeProgress(els.crossfadeRange, 0, 12);
    els.crossfadeValue.textContent = state.fadeSeconds === 0 ? 'Off' : `${state.fadeSeconds} seconds`;
    els.crossfadeButton.classList.toggle('active', state.crossfade && state.fadeSeconds > 0);
    els.crossfadeButton.querySelector('span').textContent = state.crossfade && state.fadeSeconds > 0 ? `${state.fadeSeconds}s fade` : 'Fade off';
    els.crossfadeButton.title = state.crossfade && state.fadeSeconds > 0 ? `Crossfade is on — ${state.fadeSeconds} seconds` : 'Crossfade is off';
  }

  function syncSwitch(button, enabled) {
    button.classList.toggle('is-on', enabled);
    button.setAttribute('aria-checked', String(enabled));
  }

  function syncStudioControls() {
    syncSwitch(els.crossfadeSwitch, state.crossfade);
    syncSwitch(els.spatialSwitch, state.spatialEnabled);
    syncSwitch(els.normalizerSwitch, state.normalizerEnabled);
    els.eqEnabled.checked = state.eqEnabled;
    els.eqPreset.value = ['custom', 'flat', 'bass', 'vocal', 'treble', 'warm', 'rock'].includes(state.eqPreset) ? state.eqPreset : 'custom';
    els.eqBands.querySelectorAll('input[data-eq-index]').forEach((input) => {
      const index = Number(input.dataset.eqIndex);
      input.value = state.eqValues[index];
      input.nextElementSibling.textContent = state.eqValues[index] > 0 ? `+${state.eqValues[index]}` : String(state.eqValues[index]);
    });
  }

  function openSettings() {
    state.lastFocused = document.activeElement;
    syncCrossfadeSettings();
    syncStudioControls();
    els.settingsModal.hidden = false;
    document.body.style.overflow = 'hidden';
    $('#closeSettings').focus();
  }

  function closeSettings() {
    els.settingsModal.hidden = true;
    document.body.style.overflow = '';
    state.lastFocused?.focus?.();
  }

  function setCrossfadeEnabled(enabled) {
    state.crossfade = Boolean(enabled);
    syncCrossfadeSettings();
    saveAudioSettings();
  }

  function applyEqPreset(name) {
    const preset = EQ_PRESETS[name];
    if (!preset) return;
    state.eqValues = [...preset];
    state.eqPreset = name;
    state.eqEnabled = name !== 'flat';
    els.eqPreset.value = name;
    syncStudioControls();
    applyEqualizer();
    saveAudioSettings();
  }

  /* Audio event handlers */
  state.decks.forEach((deck, index) => {
    deck.audio.addEventListener('timeupdate', () => {
      if (index !== state.activeDeck) return;
      const duration = deck.audio.duration;
      if (!state.isSeeking) {
        els.currentTime.textContent = formatTime(deck.audio.currentTime);
        els.totalTime.textContent = formatTime(duration);
        if (Number.isFinite(duration) && duration > 0) {
          const progress = Math.round((deck.audio.currentTime / duration) * 1000);
          els.progressSlider.value = progress;
          els.progressSlider.style.setProperty('--range-progress', `${progress / 10}%`);
        }
      }
      updateMediaPosition(deck.audio);
      syncMobileTimeline(deck.audio);
      syncLiveLyrics();
      if (Date.now() - state.lastAppStateSave > 2500) saveAppState();
      // Prime the second deck at the configured handover point for a real overlap.
      if (state.crossfade && state.repeat !== 'one' && state.fadeSeconds > 0 && state.isPlaying && Number.isFinite(duration) && duration > state.fadeSeconds + 1 && duration - deck.audio.currentTime <= state.fadeSeconds) {
        const list = state.lastSourceList.length ? state.lastSourceList : state.queue;
        const key = `${state.activeTrack?.id || ''}:${state.lastSourceIndex}`;
        if (state.autoFadeKey !== key) {
          const next = getNextIndex(list, state.lastSourceIndex);
          if (next >= 0) {
            state.autoFadeKey = key;
            startTrack(list[next], list, next, { manual: false, crossfade: true });
          }
        }
      }
    });

    deck.audio.addEventListener('loadedmetadata', () => {
      if (index === state.activeDeck) {
        els.totalTime.textContent = formatTime(deck.audio.duration);
        updateMediaPosition(deck.audio);
        syncMobilePlayer();
        if (state.activeTrack?.source === 'local' && !state.activeTrack.duration && Number.isFinite(deck.audio.duration)) {
          state.activeTrack.duration = deck.audio.duration;
          const localTrack = state.localTracks.find((track) => track.id === state.activeTrack.id);
          if (localTrack) {
            localTrack.duration = deck.audio.duration;
            localFileRequest('readonly', store => store.get(localTrack.id)).then(record => {
              if (!record) return;
              record.meta = { ...record.meta, duration: deck.audio.duration };
              return localFileRequest('readwrite', store => store.put(record));
            }).catch(error => console.debug('Could not save audio duration:', error));
          }
          renderLocalLibrary();
        }
      }
    });

    deck.audio.addEventListener('ended', () => {
      if (index !== state.activeDeck || !state.activeTrack) return;
      if (state.repeat === 'one') {
        deck.audio.currentTime = 0;
        deck.audio.play().catch(() => toast('Tap play to replay this track.'));
        return;
      }
      nextTrack();
    });

    deck.audio.addEventListener('play', () => {
      if (index === state.activeDeck) {
        state.isPlaying = true;
        updatePlayerState();
        saveAppState();
      }
    });

    deck.audio.addEventListener('pause', () => {
      if (index === state.activeDeck && !deck.audio.ended) {
        state.isPlaying = false;
        updatePlayerState();
        saveAppState();
      }
    });

    deck.audio.addEventListener('error', () => {
      if (index !== state.activeDeck || !state.activeTrack) return;
      const code = deck.audio.error?.code;
      const reason = code === 2 ? 'The connection interrupted this stream.'
        : code === 3 ? 'The audio could not be decoded.'
        : code === 4 ? 'This track format is not supported by your browser.'
        : 'The music stream became unavailable.';
      state.isPlaying = false;
      updatePlayerState();
      toast(`${reason} Try another track or check your connection.`);
    });
  });

  /* Navigation and search events */
  els.navItems.forEach((button) => button.addEventListener('click', () => openView(button.dataset.view)));
  $('#localLibraryShortcut').addEventListener('click', () => openView('library'));
  $('#focusSearch').addEventListener('click', () => { els.searchInput.focus(); });
  els.searchInput.addEventListener('input', () => {
    safeSet('veya_last_search_v1', els.searchInput.value);
    handleSearchInput();
    saveAppState();
  });
  els.searchInput.addEventListener('focus', () => {
    const query = els.searchInput.value.trim();
    if (query.length >= 2) {
      if (state.suggestionQuery === query && (state.suggestions.length || !els.searchSuggestions.hidden)) setSearchDropdownVisible(true);
      else handleSearchInput();
    }
  });
  els.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !els.searchSuggestions.hidden) {
      event.preventDefault(); highlightSuggestion(state.highlightedSuggestion + 1);
    } else if (event.key === 'ArrowUp' && !els.searchSuggestions.hidden) {
      event.preventDefault(); highlightSuggestion(state.highlightedSuggestion < 0 ? 0 : state.highlightedSuggestion - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commitSearch();
    } else if (event.key === 'Escape') {
      setSearchDropdownVisible(false);
    }
  });
  els.clearSearch.addEventListener('click', () => {
    els.searchInput.value = '';
    safeRemove('veya_last_search_v1');
    handleSearchInput();
    els.searchInput.focus();
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.topbar-search-wrap')) setSearchDropdownVisible(false);
  });
  $('#backButton').addEventListener('click', () => openView('home'));
  $('#forwardButton').addEventListener('click', () => openView('library'));
  $$('.search-type-tab').forEach(button => button.addEventListener('click', () => { state.searchTab = button.dataset.searchTab; renderSearchTab(); saveAppState(); }));
  $$('.mood-chip').forEach(button => button.addEventListener('click', () => { els.searchInput.value = button.dataset.mood; els.searchInput.closest('.search-box').classList.add('has-value'); state.committedQuery = ''; state.searchCatalog = { tracks: [], artists: [], albums: [] }; openView('search'); handleSearchInput(); commitSearch(); }));
  $('#openHistory').addEventListener('click', () => { openView('library'); state.libraryTab = 'history'; renderCollectionTab(); saveAppState(); });

  /* Player controls */
  els.playButton.addEventListener('click', togglePlayback);
  els.nextButton.addEventListener('click', nextTrack);
  els.previousButton.addEventListener('click', previousTrack);
  els.shuffleButton.addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    els.shuffleButton.classList.toggle('active', state.shuffle);
    els.shuffleButton.title = state.shuffle ? 'Shuffle on' : 'Shuffle off';
    saveAppState();
    toast(state.shuffle ? 'Shuffle is on.' : 'Shuffle is off.');
  });
  els.repeatButton.addEventListener('click', () => {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    els.repeatButton.classList.toggle('active', state.repeat !== 'off');
    els.repeatButton.title = `Repeat ${state.repeat}`;
    els.repeatButton.setAttribute('aria-label', `Repeat ${state.repeat}`);
    saveAppState();
    toast(`Repeat ${state.repeat}.`);
  });
  els.progressSlider.addEventListener('input', () => {
    state.isSeeking = true;
    const audio = state.decks[state.activeDeck].audio;
    if (Number.isFinite(audio.duration)) {
      const time = audio.duration * Number(els.progressSlider.value) / 1000;
      els.currentTime.textContent = formatTime(time);
      els.progressSlider.style.setProperty('--range-progress', `${Number(els.progressSlider.value) / 10}%`);
    }
  });
  els.progressSlider.addEventListener('change', () => {
    const audio = state.decks[state.activeDeck].audio;
    if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * Number(els.progressSlider.value) / 1000;
    state.isSeeking = false;
    saveAppState();
  });
  els.volumeSlider.addEventListener('input', () => {
    state.volume = Number(els.volumeSlider.value) / 100;
    state.muted = state.volume === 0;
    applyMasterVolume();
    saveAudioSettings();
  });
  els.muteButton.addEventListener('click', () => {
    state.muted = !state.muted;
    if (!state.muted && state.volume === 0) state.volume = .65;
    applyMasterVolume();
    saveAudioSettings();
  });
  els.crossfadeButton.addEventListener('click', () => {
    setCrossfadeEnabled(!state.crossfade);
    toast(state.crossfade ? `Crossfade on · ${state.fadeSeconds} seconds.` : 'Crossfade off.');
  });
  els.saveTrack.addEventListener('click', () => { if (state.activeTrack) toggleFavorite(state.activeTrack); });
  els.qualityChip.addEventListener('click', openQualityModal);
  $('#closeQuality').addEventListener('click', closeQualityModal);
  els.qualityModal.addEventListener('click', event => { if (event.target === els.qualityModal) closeQualityModal(); });
  $('#qualityDownload').addEventListener('click', () => { if (state.activeTrack) downloadTrack(state.activeTrack); closeQualityModal(); });
  $('#qualitySaveOffline').addEventListener('click', async () => { if (state.activeTrack) await saveTrackOffline(state.activeTrack); closeQualityModal(); });
  $('#lyricsButton').addEventListener('click', openLyrics);
  $('#mobileLyricsButton').addEventListener('click', openLyrics);
  $('#closeLyrics').addEventListener('click', closeLyrics);
  $('#lyricsModal').addEventListener('click', event => { if (event.target === $('#lyricsModal')) closeLyrics(); });
  $('#importLyricsButton').addEventListener('click', () => { if (!state.activeTrack) return toast('Choose a track first.'); $('#lyricsFilePicker').click(); });
  $('#lyricsFilePicker').addEventListener('change', async event => { const file = event.target.files?.[0]; if (file) await importLyricsFile(file); event.target.value = ''; });
  $('.now-playing').addEventListener('click', event => { if (event.target.closest('button')) return; if (window.matchMedia('(max-width: 780px)').matches) openMobilePlayer(); });
  $('#closeMobilePlayer').addEventListener('click', closeMobilePlayer);
  $('#mobilePlayer').addEventListener('click', event => { if (event.target === $('#mobilePlayer')) closeMobilePlayer(); });
  $('#mobilePlayerQueue').addEventListener('click', () => { closeMobilePlayer(); openQueueDrawer(); });
  $('#mobileOpenStudio').addEventListener('click', () => { closeMobilePlayer(); openSettings(); });
  $('#mobileSaveTrack').addEventListener('click', () => { if (state.activeTrack) toggleFavorite(state.activeTrack); });
  $('#mobileProgress').addEventListener('input', event => {
    const audio = state.decks[state.activeDeck].audio; if (!Number.isFinite(audio.duration)) return;
    const value = Number(event.target.value); $('#mobileCurrentTime').textContent = formatTime(audio.duration * value / 1000);
  });
  $('#mobileProgress').addEventListener('change', event => {
    const audio = state.decks[state.activeDeck].audio; if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * Number(event.target.value) / 1000;
    state.isSeeking = false; saveAppState();
  });
  $$('[data-mobile-action]').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.mobileAction;
    if (action === 'play') togglePlayback(); else if (action === 'next') nextTrack(); else if (action === 'previous') previousTrack();
    else if (action === 'shuffle') { state.shuffle = !state.shuffle; els.shuffleButton.classList.toggle('active', state.shuffle); saveAppState(); syncMobilePlayer(); }
    else if (action === 'repeat') { state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off'; els.repeatButton.classList.toggle('active', state.repeat !== 'off'); saveAppState(); syncMobilePlayer(); }
  }));
  $('#favoritesShortcut').addEventListener('click', () => { openView('library'); state.libraryTab = 'favorites'; renderCollectionTab(); saveAppState(); });
  $$('.library-tab').forEach(button => button.addEventListener('click', () => { state.libraryTab = button.dataset.libraryTab; renderCollectionTab(); saveAppState(); }));
  $('#createPlaylist').addEventListener('click', () => openPlaylistModal());
  $('#closePlaylistModal').addEventListener('click', closePlaylistModal);
  $('#cancelPlaylist').addEventListener('click', closePlaylistModal);
  els.playlistModal.addEventListener('click', event => { if (event.target === els.playlistModal) closePlaylistModal(); });
  $('#playlistForm').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('#playlistNameInput').value.trim().slice(0, 60);
    if (!name) return;
    const isRename = Boolean(state.editingPlaylistId);
    if (isRename) {
      const list = persistent.playlists.find(item => item.id === state.editingPlaylistId);
      if (list) list.name = name;
    } else {
      const list = { id: `pl-${Date.now()}`, name, tracks: state.pendingPlaylistTracks ? state.pendingPlaylistTracks.map(item => ({ ...item })) : [] };
      persistent.playlists.unshift(list); state.openPlaylistId = list.id;
    }
    state.libraryTab = 'playlists'; saveCollection(); closePlaylistModal(); openView('library'); renderCollectionTab(); toast(isRename ? 'Playlist renamed.' : 'Playlist created.');
  });
  $('#saveQueue').addEventListener('click', () => {
    const tracks = state.queue.slice();
    if (!tracks.length) return toast('Your queue is empty.');
    openPlaylistModal(null, tracks);
    $('#playlistNameInput').value = 'Queue collection';
  });
  $('#clearQueue').addEventListener('click', () => {
    state.queue = state.activeTrack ? [state.activeTrack] : [];
    state.lastSourceList = state.activeTrack ? [state.activeTrack] : [];
    state.lastSourceIndex = state.activeTrack ? 0 : -1;
    state.autoFadeKey = '';
    renderQueue();
    saveAppState();
    toast('Upcoming tracks cleared.');
  });
  $('#mobileQueueButton').addEventListener('click', openQueueDrawer);
  $('#closeQueue').addEventListener('click', closeQueueDrawer);
  els.queueBackdrop.addEventListener('click', closeQueueDrawer);

  /* Local file controls */
  $('#addFilesSide').addEventListener('click', openFilePicker);
  $('#addLocalFiles').addEventListener('click', openFilePicker);
  $('#emptyAddFiles')?.addEventListener('click', openFilePicker);
  els.filePicker.addEventListener('change', (event) => {
    addLocalFiles(event.target.files);
    event.target.value = '';
  });
  $('#playlistCoverPicker').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    await savePlaylistCover(file);
  });

  /* Audio studio controls */
  $('#sleepTimer').value = String(state.sleepTimerMinutes || 0);
  $('#sleepTimer').addEventListener('change', () => setSleepTimer(Number($('#sleepTimer').value)));
  $('#streamingPreference').value = state.streamingPreference;
  $('#streamingPreference').addEventListener('change', () => {
    state.streamingPreference = $('#streamingPreference').value === 'data' ? 'data' : 'best';
    state.decks.forEach(deck => { if (deck.audio.paused) deck.audio.preload = state.streamingPreference === 'data' ? 'metadata' : 'auto'; });
    saveAudioSettings();
    toast(state.streamingPreference === 'data' ? 'Metadata-only preloading enabled.' : 'Audio will load ahead when possible.');
  });
  $('#openSettings').addEventListener('click', openSettings);
  $('#topSettings').addEventListener('click', openSettings);
  $('#playerStudio').addEventListener('click', openSettings);
  $('#closeSettings').addEventListener('click', closeSettings);
  $('#doneSettings').addEventListener('click', closeSettings);
  els.settingsModal.addEventListener('click', (event) => { if (event.target === els.settingsModal) closeSettings(); });
  els.crossfadeSwitch.addEventListener('click', () => {
    setCrossfadeEnabled(!state.crossfade);
    toast(state.crossfade ? 'Crossfade enabled.' : 'Crossfade disabled.');
  });
  els.crossfadeRange.addEventListener('input', () => {
    state.fadeSeconds = Number(els.crossfadeRange.value);
    if (state.fadeSeconds === 0) state.crossfade = false;
    syncCrossfadeSettings();
    saveAudioSettings();
  });
  els.spatialSwitch.addEventListener('click', async () => {
    const enabling = !state.spatialEnabled;
    if (enabling) {
      if (state.graphFailed && !state.graphReady) { toast('8D sound is unavailable because this browser cannot process audio.'); return; }
      const ready = await ensureAudioGraphActive();
      if (!ready) return;
      if (!state.decks.every((deck) => deck.panner)) { toast('This browser does not support stereo panning.'); return; }
    }
    state.spatialEnabled = enabling;
    if (state.spatialEnabled && state.isPlaying) startSpatialMotion();
    else if (!state.spatialEnabled) stopSpatialMotion();
    syncStudioControls();
    saveAudioSettings();
    toast(state.spatialEnabled ? '8D stereo orbit enabled. Headphones recommended.' : '8D sound disabled.');
  });

  els.normalizerSwitch.addEventListener('click', async () => {
    const enabling = !state.normalizerEnabled;
    if (enabling) {
      if (state.graphFailed && !state.graphReady) { toast('Audio processing is unavailable in this browser.'); return; }
      const ready = await ensureAudioGraphActive();
      if (!ready) return;
    }
    state.normalizerEnabled = enabling;
    applyNormalizer();
    syncStudioControls();
    saveAudioSettings();
    toast(state.normalizerEnabled ? 'Loudness normalization enabled.' : 'Loudness normalization disabled.');
  });

  els.eqEnabled.addEventListener('change', async () => {
    const enabling = els.eqEnabled.checked;
    if (enabling) {
      if (state.graphFailed && !state.graphReady) {
        els.eqEnabled.checked = false;
        toast('The equalizer is unavailable in this browser.');
        return;
      }
      const ready = await ensureAudioGraphActive();
      if (!ready) { els.eqEnabled.checked = false; return; }
    }
    state.eqEnabled = enabling;
    applyEqualizer();
    if (state.eqEnabled) { state.eqPreset = 'custom'; els.eqPreset.value = 'custom'; }
    saveAudioSettings();
  });

  els.eqBands.addEventListener('input', (event) => {
    const input = event.target.closest('input[data-eq-index]');
    if (!input) return;
    const index = Number(input.dataset.eqIndex);
    state.eqValues[index] = Number(input.value);
    input.nextElementSibling.textContent = state.eqValues[index] > 0 ? `+${state.eqValues[index]}` : String(state.eqValues[index]);
    if (state.graphFailed && !state.graphReady) {
      toast('The equalizer is unavailable in this browser.');
      return;
    }
    state.eqEnabled = true;
    els.eqEnabled.checked = true;
    state.eqPreset = 'custom';
    els.eqPreset.value = 'custom';
    if (!state.graphReady && !state.graphFailed) {
      ensureAudioGraphActive().then((ready) => {
        if (ready) applyEqualizer();
        else { state.eqEnabled = false; els.eqEnabled.checked = false; }
      });
    } else {
      applyEqualizer();
    }
    saveAudioSettings();
  });
  els.eqPreset.addEventListener('change', async () => {
    const preset = els.eqPreset.value;
    if (preset !== 'flat' && state.graphFailed && !state.graphReady) {
      els.eqPreset.value = 'flat';
      toast('The equalizer is unavailable in this browser.');
      return;
    }
    if (preset !== 'flat' && !state.graphReady && !state.graphFailed) {
      const ready = await ensureAudioGraphActive();
      if (!ready) { els.eqPreset.value = 'flat'; return; }
    }
    applyEqPreset(preset);
  });
  $('#resetEq').addEventListener('click', () => {
    applyEqPreset('flat');
    toast('Equalizer reset to flat.');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!els.settingsModal.hidden) closeSettings();
      if (!els.qualityModal.hidden) closeQualityModal();
      if (!els.playlistModal.hidden) closePlaylistModal();
      if (!els.mobilePlayer.hidden) closeMobilePlayer();
      if (state.queueDrawerOpen) closeQueueDrawer();
    }
    if ((event.metaKey || event.ctrlKey) && event.key === ',') { event.preventDefault(); openSettings(); }
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (event.code === 'Space' && !editing && document.activeElement?.tagName !== 'BUTTON' && els.settingsModal.hidden) {
      event.preventDefault(); togglePlayback();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveAppState();
    else { checkSleepTimer(); if (state.isPlaying && state.audioContext?.state === 'suspended') state.audioContext.resume().catch(() => {}); }
  });
  window.addEventListener('online', () => toast('Back online.'));
  window.addEventListener('offline', () => toast('Offline mode: local and saved offline audio remains available.'));
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); state.deferredInstallPrompt = event; $('#installAppButton').hidden = false;
  });
  window.addEventListener('appinstalled', () => { state.deferredInstallPrompt = null; $('#installAppButton').hidden = true; toast('Veya installed.'); });
  const isIOSDevice = /iphone|ipad|ipod/i.test(navigator.userAgent) && !('standalone' in navigator && navigator.standalone);
  if (isIOSDevice) $('#installAppButton').hidden = false;
  $('#installAppButton').addEventListener('click', async () => {
    if (state.deferredInstallPrompt) { state.deferredInstallPrompt.prompt(); await state.deferredInstallPrompt.userChoice; state.deferredInstallPrompt = null; $('#installAppButton').hidden = true; }
    else if (isIOSDevice) toast('In Safari, tap Share, then choose Add to Home Screen.');
    else toast('Use your browser menu and choose Install Veya or Add to Home Screen.');
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') { window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Veya offline shell could not be registered:', error))); }
  window.addEventListener('pagehide', saveAppState);
  window.addEventListener('beforeunload', saveAppState);

  /* Initial UI */
  syncCrossfadeSettings();
  syncStudioControls();
  applyMasterVolume();
  updateRangeProgress(els.crossfadeRange, 0, 12);
  els.volumeSlider.value = Math.round(state.volume * 100);
  renderQueue();
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#lyricsModal').hidden) closeLyrics(); });
  initialiseLibrary().then(() => { renderRecentlyPlayed(); restoreSleepTimer(); });
  loadTrending();
})();
