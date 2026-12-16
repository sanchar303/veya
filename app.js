(() => {
  'use strict';

  const API_BASES = ['https://api.audius.co/v1', 'https://discoveryprovider.audius.co/v1'];
  const APP_NAME = 'veya_web_player';
  const DB_NAME = 'veya_library_v1';
  const DB_VERSION = 1;
  let libraryDB = null;
  const persistent = { favorites: [], playlists: [], local: [] };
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
    views: { home: $('#homeView'), search: $('#searchView'), library: $('#libraryView') },
    navItems: $$('[data-view]'), trendingGrid: $('#trendingGrid'), searchResults: $('#searchResults'),
    searchStatus: $('#searchStatus'), searchCount: $('#searchCount'), resultsToolbar: $('#resultsToolbar'),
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
    eqEnabled: $('#eqEnabled'), eqPreset: $('#eqPreset'), eqBands: $('#eqBands'), toast: $('#toast')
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
    lastSourceList: [],
    lastSourceIndex: -1,
    objectUrls: new Set(),
    userStartedAudio: false,
    lastFocused: null,
    appStateRestored: false,
    restoringAppState: false,
    lastAppStateSave: 0,
    restorePosition: 0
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
      duration: Number(raw.duration) || 0,
      artwork: extractArtwork(raw),
      source,
      streamable: raw.is_streamable !== false,
      downloadable: source !== 'local' && (raw.is_downloadable === true || raw.downloadable === true || raw.isDownloadable === true) && raw.is_download_gated !== true && raw.isDownloadGated !== true,
      originalAvailable: raw.is_original_available === true || raw.isOriginalAvailable === true || raw.originalAvailable === true,
      originalFilename: raw.orig_filename || raw.original_filename || raw.originalFilename || '',
      license: raw.license || raw.license_type || '',
      streamUrl: typeof (raw.stream_url || raw.streamUrl) === 'string' && /^https?:\/\//i.test(raw.stream_url || raw.streamUrl) ? (raw.stream_url || raw.streamUrl) : '',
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
    const params = new URLSearchParams({ query, limit: '30', sort_method: 'relevant' });
    const data = await apiFetch(`/tracks/search?${params.toString()}`, signal);
    return extractTrackArray(data).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable);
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

  function showCommittedSearch(tracks, query) {
    state.committedResults = tracks;
    state.committedQuery = query;
    els.searchCount.textContent = `${tracks.length} TRACK${tracks.length === 1 ? '' : 'S'}`;
    els.searchStatus.textContent = tracks.length ? `Showing tracks for “${query}”. Select a result to listen.` : `No tracks found for “${query}”. Try another title, spelling or artist.`;
    els.resultsToolbar.hidden = tracks.length === 0;
    renderRows(els.searchResults, tracks, {
      empty: `<div class="empty-state"><div class="empty-disc">⌕</div><strong>No tracks found.</strong><span>Try a different spelling or search by artist.</span></div>`
    });
    saveAppState();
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
      const tracks = await fetchFullSearch(query, controller.signal);
      if (token !== state.searchPageToken || query !== els.searchInput.value.trim()) return;
      showCommittedSearch(tracks, query);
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
      return `<div class="result-row ${active ? 'playing' : ''}" data-row-index="${index}" role="button" tabindex="0" aria-label="Play ${escapeHtml(track.title)}">
        <div class="result-track"><div class="result-art">${artworkMarkup(track, 'result-art-fallback')}</div><div class="result-main"><strong>${active ? '<span class="row-play">♫</span>' : ''}${escapeHtml(track.title)}</strong><span>${escapeHtml(options.local ? track.fileName : track.artist)}</span></div></div>
        <div class="result-artist">${escapeHtml(second)}</div><div class="result-duration"><span>${formatTime(track.duration)}</span>${options.local ? `<button class="row-delete" type="button" data-delete-local="${index}" aria-label="Delete ${escapeHtml(track.title)}" title="Remove from library">×</button>` : ''}<button class="row-download" type="button" data-download-row="${index}" aria-label="Download ${escapeHtml(track.title)}" title="${track.source === 'local' ? 'Download local file' : track.downloadable ? (track.originalAvailable ? 'Download original audio' : 'Download available audio') : 'Artist has not enabled downloads'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 18v2h16v-2"/></svg></button></div>
      </div>`;
    }).join('');
    $$('[data-delete-local]', container).forEach(button => button.addEventListener('click', async event => { event.stopPropagation(); const track = tracks[Number(button.dataset.deleteLocal)]; if (!track || !confirm(`Remove “${track.title}” from your library?`)) return; try { await localFileRequest('readwrite', store => store.delete(track.id)); } catch (_) {} state.localTracks = state.localTracks.filter(item => item.id !== track.id); const url = track.objectUrl; if (url) { URL.revokeObjectURL(url); state.objectUrls.delete(url); } if (state.activeTrack?.id === track.id && state.activeTrack?.source === 'local') { state.decks[state.activeDeck].audio.pause(); state.activeTrack = null; state.isPlaying = false; state.decks[state.activeDeck].audio.removeAttribute('src'); state.decks[state.activeDeck].audio.load(); els.nowTitle.textContent = 'Nothing playing'; els.nowArtist.textContent = ''; els.queueTrackTitle.textContent = 'Nothing playing yet'; els.queueTrackArtist.textContent = 'Choose a track to begin'; } persistent.favorites = persistent.favorites.filter(item => !(item.source === 'local' && item.id === track.id)); state.savedTracks = new Set(persistent.favorites.map(item => `${item.source}:${item.id}`)); persistent.playlists.forEach(list => { list.tracks = list.tracks.filter(item => !(item.source === 'local' && item.id === track.id)); }); state.queue = state.queue.filter(item => !(item.source === 'local' && item.id === track.id)); state.lastSourceList = state.lastSourceList.filter(item => !(item.source === 'local' && item.id === track.id)); if (state.activeTrack) state.lastSourceIndex = state.lastSourceList.findIndex(item => item.id === state.activeTrack.id && item.source === state.activeTrack.source); saveCollection(); renderLocalLibrary(); renderCollectionTab(); saveAppState(); toast('Removed from your library.'); }));
    $$('[data-download-row]', container).forEach((button) => {
      button.addEventListener('click', (event) => { event.stopPropagation(); downloadTrack(tracks[Number(button.dataset.downloadRow)]); });
    });
    $$('.result-row', container).forEach((row) => {
      const index = Number(row.dataset.rowIndex);
      row.addEventListener('click', (event) => { if (event.target.closest('[data-download-row]')) return; playFromList(tracks, index, { manual: true }); });
      row.addEventListener('keydown', (event) => {
        if (event.target.closest('[data-download-row]')) return;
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

  async function loadTrending() {
    try {
      const params = new URLSearchParams({ time: 'week', limit: '8' });
      const data = await apiFetch(`/tracks/trending?${params.toString()}`);
      const tracks = extractTrackArray(data).map((track) => normaliseTrack(track)).filter((track) => track && track.streamable).slice(0, 8);
      if (!tracks.length) throw new Error('No trending tracks are available right now.');
      renderTrackCards(els.trendingGrid, tracks);
      if (!state.appStateRestored) {
        state.queue = tracks.slice();
        renderQueue();
        saveAppState();
      }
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
      muted: state.muted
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
    const fileType = (track.fileType || '').toUpperCase();
    const isLossless = track.source === 'local' && /FLAC|WAV|AIFF|AIF|ALAC/.test(fileType);
    const label = isLossless ? 'LOSSLESS FILE' : track.source === 'local' ? 'LOCAL SOURCE' : 'ONLINE · 320K';
    els.qualityChip.classList.toggle('lossless', isLossless);
    els.qualityChip.querySelector('span:last-child').textContent = label;
    els.qualityChip.title = isLossless ? 'Local lossless file. Browser and device output still affect final playback.' : track.source === 'local' ? 'Local audio source file.' : 'Audius streams at up to 320 kbps / 48 kHz. Artist-enabled downloads may provide the original lossless file.';
    updateMediaSession(track);
    if (state.committedResults.length) renderRows(els.searchResults, state.committedResults);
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
    } catch (_) { /* Media Session support varies by browser. */ }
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
    const list = state.lastSourceList.length ? state.lastSourceList : state.queue;
    if (!list.length) return;
    const next = getNextIndex(list, state.lastSourceIndex);
    if (next < 0) { pausePlayback(); return; }
    startTrack(list[next], list, next, { manual: false, crossfade: true });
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
    const upcoming = state.queue.filter((track) => !(active && track.id === active.id && track.source === active.source)).slice(0, 20);
    els.queueCount.textContent = `${upcoming.length} TRACK${upcoming.length === 1 ? '' : 'S'}`;
    if (!upcoming.length) {
      els.queueList.innerHTML = '<div class="queue-empty"><span class="queue-empty-mark">⌁</span><span>Your queue is quiet.<br>Choose a track to fill it.</span></div>';
      return;
    }
    els.queueList.innerHTML = upcoming.map((track, index) => `
      <div class="queue-row" data-queue-index="${index}" role="button" tabindex="0" aria-label="Play ${escapeHtml(track.title)}">
        <span class="queue-row-number">${String(index + 1).padStart(2, '0')}</span>
        <span class="queue-row-art">${artworkMarkup(track)}</span>
        <span class="queue-row-copy"><strong>${escapeHtml(track.title)}</strong><span>${escapeHtml(track.artist)}</span></span>
        <span class="queue-row-time">${formatTime(track.duration)}</span>
      </div>`).join('');
    $$('.queue-row', els.queueList).forEach((row) => {
      const index = Number(row.dataset.queueIndex);
      row.addEventListener('click', () => playFromList(upcoming, index, { manual: true }));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); playFromList(upcoming, index, { manual: true }); }
      });
    });
  }


  function openLibraryDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('Persistent browser storage is unavailable.'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('localFiles')) db.createObjectStore('localFiles', { keyPath: 'id' });
      };
      request.onsuccess = () => { libraryDB = request.result; resolve(libraryDB); };
      request.onerror = () => reject(request.error || new Error('Could not open your library.'));
    });
  }
  function localFileRequest(mode, action) {
    return new Promise((resolve, reject) => {
      if (!libraryDB) return reject(new Error('Library storage is not ready.'));
      const tx = libraryDB.transaction('localFiles', mode);
      const req = action(tx.objectStore('localFiles'));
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
    saveAppState();
  };
  function serialTrack(track) {
    return {
      id: track.id, title: track.title, artist: track.artist, duration: track.duration,
      artwork: track.artwork, source: track.source, permalink: track.permalink, genre: track.genre,
      fileName: track.fileName, fileType: track.fileType, streamable: track.streamable !== false,
      downloadable: track.downloadable === true, originalAvailable: track.originalAvailable === true,
      originalFilename: track.originalFilename || '', license: track.license || '', streamUrl: track.streamUrl || ''
    };
  }
  function saveAppState() {
    if (state.restoringAppState) return;
    try {
      const audio = state.decks?.[state.activeDeck]?.audio;
      const snapshot = {
        version: 1,
        currentView: state.currentView,
        libraryTab: state.libraryTab,
        shuffle: state.shuffle,
        repeat: state.repeat,
        searchQuery: els.searchInput.value || '',
        committedQuery: state.committedQuery || '',
        committedResults: state.committedResults.slice(0, 40).map(serialTrack),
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
    if (!snapshot || snapshot.version !== 1) return;
    state.appStateRestored = true;
    state.shuffle = snapshot.shuffle === true;
    state.repeat = ['off', 'all', 'one'].includes(snapshot.repeat) ? snapshot.repeat : 'off';
    state.libraryTab = ['local', 'favorites', 'playlists'].includes(snapshot.libraryTab) ? snapshot.libraryTab : 'local';
    state.currentView = ['home', 'search', 'library'].includes(snapshot.currentView) ? snapshot.currentView : 'home';
    state.committedQuery = typeof snapshot.committedQuery === 'string' ? snapshot.committedQuery : '';
    state.committedResults = restoreTrackList(snapshot.committedResults);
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
      showCommittedSearch(state.committedResults, state.committedQuery);
    }
    if (state.currentView === 'library') renderCollectionTab();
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
    await Promise.all(pending.map(async track => {
      try {
        const record = await localFileRequest('readonly', store => store.get(track.id));
        if (!record?.blob) return;
        const duration = await readAudioDuration(record.blob);
        if (!duration) return;
        track.duration = duration;
        record.meta = { ...record.meta, duration };
        await localFileRequest('readwrite', store => store.put(record));
      } catch (error) { console.debug('Could not read audio duration:', track.fileName, error); }
    }));
    renderLocalLibrary();
    if (state.libraryTab !== 'local') renderCollectionTab();
  }

  async function initialiseLibrary() {
    const savedFavorites = readJSON('veya_favorites_v1', []);
    const savedPlaylists = readJSON('veya_playlists_v1', []);
    persistent.favorites = Array.isArray(savedFavorites) ? savedFavorites.filter(item => item && item.id) : [];
    persistent.playlists = Array.isArray(savedPlaylists) ? savedPlaylists.filter(list => list && list.id && Array.isArray(list.tracks)) : [];
    state.savedTracks = new Set(persistent.favorites.map(t => `${t.source}:${t.id}`));
    try {
      await openLibraryDB();
      requestPersistentBrowserStorage();
      const records = await localFileRequest('readonly', store => store.getAll());
      state.localTracks = (records || []).map(record => {
        const url = URL.createObjectURL(record.blob); state.objectUrls.add(url);
        return normaliseTrack({ ...record.meta, id: record.id, objectUrl: url }, 'local');
      });
    } catch (error) { console.warn('Veya persistent library:', error); toast('Persistent local library is unavailable in this browser.'); }
    restoreAppState();
    renderLocalLibrary();
    renderCollectionTab();
    hydrateLocalDurations();
  }
  function renderCollectionTab() {
    const panel = $('#playlistPanel');
    const localResults = $('#localResults');
    const localToolbar = $('#localToolbar');
    const info = $('.local-info');
    const tab = state.libraryTab;
    $$('.library-tab').forEach(button => button.classList.toggle('active', button.dataset.libraryTab === tab));
    if (tab === 'local') {
      localResults.hidden = false; localToolbar.hidden = !state.localTracks.length; panel.hidden = true; if (info) info.hidden = false;
      renderLocalLibrary(); return;
    }
    localResults.hidden = true; localToolbar.hidden = true; panel.hidden = false; if (info) info.hidden = true;
    if (tab === 'favorites') {
      panel.innerHTML = `<div class="collection-heading"><h2>Favourites</h2><span>${persistent.favorites.length} tracks</span></div><div class="results-toolbar"><span>TRACK</span><span>ARTIST</span><span class="align-right">TIME</span></div><div class="results-list" id="favoritesRows"></div>`;
      renderRows($('#favoritesRows'), persistent.favorites.map(t => t.source === 'local' ? state.localTracks.find(local => local.id === t.id) : normaliseTrack(t, t.source || 'online')).filter(Boolean), { empty: '<div class="empty-state"><strong>No favourites yet.</strong><span>Save tracks with the heart button while listening.</span></div>' });
    } else {
      panel.innerHTML = `<div class="collection-heading"><h2>Playlists</h2><span>${persistent.playlists.length} playlists</span></div><div class="playlist-grid">${persistent.playlists.map((list, i) => `<button class="playlist-card" data-open-playlist="${i}"><span class="playlist-card-art">♫</span><strong>${escapeHtml(list.name)}</strong><small>${list.tracks.length} tracks</small></button>`).join('') || '<div class="empty-state"><strong>Your playlists start here.</strong><span>Create a playlist to organise your music.</span></div>'}</div><div id="openedPlaylist"></div>`;
      $$('[data-open-playlist]', panel).forEach(button => button.addEventListener('click', () => {
        const list = persistent.playlists[Number(button.dataset.openPlaylist)]; const target = $('#openedPlaylist');
        target.innerHTML = `<div class="collection-heading"><h2>${escapeHtml(list.name)}</h2><button class="text-button" id="addCurrentToPlaylist">Add current track</button><button class="text-button" id="deletePlaylist">Delete</button></div><div class="results-list" id="playlistRows"></div>`;
        renderRows($('#playlistRows'), list.tracks.map(t => t.source === 'local' ? state.localTracks.find(local => local.id === t.id) : normaliseTrack(t, t.source || 'online')).filter(Boolean), { empty: '<div class="empty-state"><strong>This playlist is empty.</strong><span>Play a track and add it from the player.</span></div>' });
        $('#addCurrentToPlaylist').onclick = () => { if (!state.activeTrack) return toast('Play a track first.'); const key = `${state.activeTrack.source}:${state.activeTrack.id}`; if (!list.tracks.some(t => `${t.source}:${t.id}` === key)) list.tracks.push(serialTrack(state.activeTrack)); saveCollection(); renderCollectionTab(); toast('Added to playlist.'); };
        $('#deletePlaylist').onclick = () => { if (confirm(`Delete “${list.name}”?`)) { persistent.playlists.splice(Number(button.dataset.openPlaylist), 1); saveCollection(); renderCollectionTab(); } };
      }));
    }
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
  $('#favoritesShortcut').addEventListener('click', () => { openView('library'); state.libraryTab = 'favorites'; renderCollectionTab(); saveAppState(); });
  $$('.library-tab').forEach(button => button.addEventListener('click', () => { state.libraryTab = button.dataset.libraryTab; renderCollectionTab(); saveAppState(); }));
  $('#createPlaylist').addEventListener('click', () => {
    const name = prompt('Playlist name'); if (!name || !name.trim()) return;
    persistent.playlists.unshift({ id: `pl-${Date.now()}`, name: name.trim().slice(0, 60), tracks: [] }); saveCollection();
    state.libraryTab = 'playlists'; renderCollectionTab(); saveAppState(); toast('Playlist created.');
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

  /* Local file controls */
  $('#addFilesSide').addEventListener('click', openFilePicker);
  $('#addLocalFiles').addEventListener('click', openFilePicker);
  $('#emptyAddFiles')?.addEventListener('click', openFilePicker);
  els.filePicker.addEventListener('change', (event) => {
    addLocalFiles(event.target.files);
    event.target.value = '';
  });

  /* Audio studio controls */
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
    if (event.key === 'Escape' && !els.settingsModal.hidden) closeSettings();
    if ((event.metaKey || event.ctrlKey) && event.key === ',') { event.preventDefault(); openSettings(); }
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (event.code === 'Space' && !editing && document.activeElement?.tagName !== 'BUTTON' && els.settingsModal.hidden) {
      event.preventDefault(); togglePlayback();
    }
  });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveAppState(); });
  window.addEventListener('pagehide', saveAppState);
  window.addEventListener('beforeunload', () => {
    saveAppState();
    if (state.spatialFrame) cancelAnimationFrame(state.spatialFrame);
    state.decks.forEach((deck) => deck.audio.pause());
    state.objectUrls.forEach((url) => URL.revokeObjectURL(url));
  });

  /* Initial UI */
  syncCrossfadeSettings();
  syncStudioControls();
  applyMasterVolume();
  updateRangeProgress(els.crossfadeRange, 0, 12);
  els.volumeSlider.value = Math.round(state.volume * 100);
  renderQueue();
  initialiseLibrary();
  loadTrending();
})();
