(() => {
  'use strict';

  const SONGS = Array.isArray(window.SONGS_DATA) ? window.SONGS_DATA : [];
  const STORE_PREFIX = 'lyrics-player.';

  const el = {
    audio: document.getElementById('audio'),
    sidebar: document.getElementById('sidebar'),
    backdrop: document.getElementById('lib-backdrop'),
    libToggle: document.getElementById('lib-toggle'),
    search: document.getElementById('search'),
    list: document.getElementById('song-list'),
    songCount: document.getElementById('song-count'),
    coverBig: document.getElementById('cover-big'),
    coverBigImg: document.getElementById('cover-big-img'),
    coverBigInit: document.getElementById('cover-big-init'),
    npLabel: document.getElementById('np-label'),
    npTitle: document.getElementById('np-title'),
    npArtist: document.getElementById('np-artist'),
    lyrics: document.getElementById('lyrics'),
    lyricsInner: document.getElementById('lyrics-inner'),
    lrcStatus: document.getElementById('lrc-status'),
    miniCover: document.getElementById('mini-cover'),
    miniCoverImg: document.getElementById('mini-cover-img'),
    miniCoverInit: document.getElementById('mini-cover-init'),
    miniTitle: document.getElementById('mini-title'),
    miniArtist: document.getElementById('mini-artist'),
    btnPlay: document.getElementById('btn-play'),
    btnPrev: document.getElementById('btn-prev'),
    btnNext: document.getElementById('btn-next'),
    btnShuffle: document.getElementById('btn-shuffle'),
    btnRepeat: document.getElementById('btn-repeat'),
    btnMute: document.getElementById('btn-mute'),
    seek: document.getElementById('seek'),
    volume: document.getElementById('volume'),
    curTime: document.getElementById('cur-time'),
    durTime: document.getElementById('dur-time'),
  };

  const state = {
    songs: SONGS,
    query: '',
    current: -1,
    playing: false,
    shuffle: false,
    repeat: 'off',
    lyrics: [],
    lyricMeta: {},
    active: -1,
    seeking: false,
    userScrollUntil: 0,
  };

  let rafId = 0;
  let lastVolume = 1;
  const HUES = [14, 30, 46, 96, 158, 188, 210, 330];

  function readStore(key) {
    try {
      return localStorage.getItem(STORE_PREFIX + key);
    } catch {
      return null;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(STORE_PREFIX + key, value);
    } catch {
      /* приватный режим — не страшно */
    }
  }

  function currentSong() {
    return state.songs[state.current] || null;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function hashHue(key) {
    let hash = 0;
    for (const char of String(key)) {
      hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    }
    return HUES[hash % HUES.length];
  }

  function initials(text) {
    const parts = String(text).trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '♪';
    if (parts.length === 1) {
      return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
    }
    return parts
      .slice(0, 2)
      .map((part) => Array.from(part)[0])
      .join('')
      .toUpperCase();
  }

  function paintCover(song, wrap, img, init) {
    const hue = hashHue(song ? song.id || song.title : '');
    wrap.style.background = `linear-gradient(140deg, hsl(${hue} 58% 63%), hsl(${(hue + 26) % 360} 52% 41%))`;
    init.textContent = song ? initials(song.title || song.artist || '♪') : '♪';

    if (song && song.cover) {
      init.hidden = true;
      img.hidden = false;
      img.alt = song.title || '';
      img.src = song.cover;
      img.onerror = () => {
        img.hidden = true;
        init.hidden = false;
      };
    } else {
      init.hidden = false;
      img.hidden = true;
      img.alt = '';
      img.removeAttribute('src');
    }
  }

  function createCover(song, extraClass) {
    const wrap = document.createElement('div');
    wrap.className = 'cover ' + extraClass;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    const init = document.createElement('span');
    init.className = 'cover-init';
    wrap.append(img, init);
    paintCover(song, wrap, img, init);
    return wrap;
  }

  function createEq() {
    const eq = document.createElement('span');
    eq.className = 'eq';
    eq.setAttribute('aria-hidden', 'true');
    eq.innerHTML = '<span></span><span></span><span></span>';
    return eq;
  }

  function parseLrc(text) {
    const meta = {};
    const lines = [];
    if (!text) return { lines, meta };

    for (const raw of String(text).split(/\r?\n/)) {
      const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      const times = [];
      let match;
      let lastIndex = 0;

      while ((match = timeRe.exec(raw)) !== null) {
        const minutes = Number(match[1]);
        const seconds = Number(match[2]);
        const fraction = match[3] ? Number('0.' + match[3]) : 0;
        times.push(minutes * 60 + seconds + fraction);
        lastIndex = timeRe.lastIndex;
      }

      if (!times.length) {
        const tag = raw.match(/^\s*\[(\w+):(.*?)\]\s*$/);
        if (tag) meta[tag[1].toLowerCase()] = tag[2].trim();
        continue;
      }

      const lineText = raw.slice(lastIndex).trim();
      if (!lineText) continue;
      for (const time of times) lines.push({ time, text: lineText });
    }

    lines.sort((a, b) => a.time - b.time);
    return { lines, meta };
  }

  function updateCurrentClasses() {
    for (const row of el.list.querySelectorAll('.song')) {
      const index = Number(row.dataset.index);
      row.classList.toggle('is-current', index === state.current);
      row.classList.toggle('is-playing', index === state.current && state.playing);
    }
  }

  function updatePlayState() {
    document.body.classList.toggle('is-playing', state.playing);
    el.btnPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
    const song = currentSong();
    if (!song) {
      el.npLabel.textContent = 'Ничего не играет';
    } else if (state.playing) {
      el.npLabel.textContent = 'Сейчас играет';
    } else {
      el.npLabel.textContent = el.audio.currentTime > 0 ? 'Пауза' : 'Выбрано';
    }
    updateCurrentClasses();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
    }
  }

  function updateProgress() {
    const duration = el.audio.duration;
    const time = el.audio.currentTime || 0;
    el.curTime.textContent = formatTime(time);
    if (Number.isFinite(duration) && duration > 0) {
      const ratio = Math.min(1, time / duration);
      el.seek.value = String(Math.round(ratio * 1000));
      el.seek.style.setProperty('--p', (ratio * 100).toFixed(2) + '%');
    } else {
      el.seek.value = '0';
      el.seek.style.setProperty('--p', '0%');
    }
  }

  function autoScrollTo(node) {
    if (performance.now() < state.userScrollUntil) return;
    const box = el.lyrics;
    const boxRect = box.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    const delta = nodeRect.top + nodeRect.height / 2 - (boxRect.top + boxRect.height / 2);
    if (Math.abs(delta) < 4) return;
    box.scrollTo({ top: box.scrollTop + delta, behavior: 'smooth' });
  }

  function updateActiveLine(time = el.audio.currentTime || 0) {
    const lines = state.lyrics;
    if (!lines.length) {
      state.active = -1;
      return;
    }

    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= time + 0.12) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (found === state.active) return;
    state.active = found;

    const nodes = el.lyricsInner.querySelectorAll('.lyric-line');
    nodes.forEach((node, index) => node.classList.toggle('is-active', index === found));
    if (found >= 0 && nodes[found]) autoScrollTo(nodes[found]);
  }

  function showLyricsMessage(title, text) {
    el.lyricsInner.textContent = '';
    const box = document.createElement('div');
    box.className = 'lyrics-empty';
    const heading = document.createElement('strong');
    heading.textContent = title;
    const body = document.createElement('span');
    body.textContent = text;
    box.append(heading, body);
    el.lyricsInner.append(box);
    state.active = -1;
  }

  function renderLyrics() {
    el.lyricsInner.textContent = '';
    state.active = -1;

    if (!currentSong()) {
      el.lrcStatus.textContent = '';
      showLyricsMessage('Текст песни', 'Выбери трек слева — текст появится здесь.');
      return;
    }

    if (!state.lyrics.length) {
      el.lrcStatus.textContent = '';
      showLyricsMessage('Текст не добавлен', 'Положи рядом с треком .lrc файл с тем же именем и выполни npm run build.');
      return;
    }

    el.lrcStatus.textContent = 'синхронизировано';
    const frag = document.createDocumentFragment();
    state.lyrics.forEach((line) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lyric-line';
      button.textContent = line.text;
      button.addEventListener('click', () => {
        el.audio.currentTime = line.time;
        updateProgress();
        updateActiveLine(line.time);
        if (!state.playing) play();
      });
      frag.append(button);
    });
    el.lyricsInner.append(frag);
    el.lyrics.scrollTop = 0;
  }

  function renderLibrary() {
    el.list.textContent = '';
    const total = state.songs.length;
    el.songCount.textContent = total ? String(total) : '';

    if (!total) {
      const box = document.createElement('div');
      box.className = 'lib-empty';
      box.innerHTML =
        '<strong>Пока пусто</strong>Добавь аудиофайл в папку <code>songs/</code> и выполни <code>npm run build</code>.';
      el.list.append(box);
      return;
    }

    const query = state.query.trim().toLowerCase();
    const filtered = query
      ? state.songs.filter((song) => `${song.title} ${song.artist}`.toLowerCase().includes(query))
      : state.songs;

    if (!filtered.length) {
      const box = document.createElement('div');
      box.className = 'lib-empty';
      box.innerHTML = '<strong>Ничего не найдено</strong>Попробуй другой запрос.';
      el.list.append(box);
      updateCurrentClasses();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const song of filtered) {
      frag.append(createSongRow(song, state.songs.indexOf(song)));
    }
    el.list.append(frag);
    updateCurrentClasses();
  }

  function createSongRow(song, index) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'song';
    row.dataset.index = String(index);

    const meta = document.createElement('span');
    meta.className = 'song-meta';
    const title = document.createElement('span');
    title.className = 'song-title';
    title.textContent = song.title || 'Без названия';
    const artist = document.createElement('span');
    artist.className = 'song-artist';
    artist.textContent = song.artist || 'Неизвестный исполнитель';
    meta.append(title, artist);

    const duration = document.createElement('span');
    duration.className = 'song-dur';
    duration.dataset.durFor = song.id;
    duration.textContent = song._dur ? formatTime(song._dur) : '';

    row.append(createCover(song, 'cover--thumb'), meta, createEq(), duration);
    row.addEventListener('click', () => {
      loadSong(index, true);
      closeLibrary();
    });
    return row;
  }

  function updateDurationLabel(song) {
    if (!song._dur) return;
    for (const node of el.list.querySelectorAll('.song-dur')) {
      if (node.dataset.durFor === song.id) node.textContent = formatTime(song._dur);
    }
    if (song === currentSong()) el.durTime.textContent = formatTime(song._dur);
  }

  function primeDurations() {
    const queue = state.songs.filter((song) => !song._dur);
    let active = 0;

    const pump = () => {
      while (active < 3 && queue.length) {
        const song = queue.shift();
        active += 1;
        const probe = new Audio();
        probe.preload = 'metadata';
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          active -= 1;
          pump();
        };
        probe.addEventListener(
          'loadedmetadata',
          () => {
            if (Number.isFinite(probe.duration)) {
              song._dur = probe.duration;
              updateDurationLabel(song);
            }
            finish();
          },
          { once: true },
        );
        probe.addEventListener('error', finish, { once: true });
        probe.src = song.src;
      }
    };
    pump();
  }

  function updateMediaSession(song) {
    if (!('mediaSession' in navigator)) return;
    const artwork = song.cover ? [{ src: new URL(song.cover, location.href).href, sizes: '512x512' }] : [];
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title || 'Без названия',
        artist: song.artist || '',
        artwork,
      });
    } catch {
      /* старый браузер */
    }
  }

  function loadSong(index, autoplay = false) {
    if (index < 0 || index >= state.songs.length) return;
    const song = state.songs[index];

    const parsed = parseLrc(song.lrc || '');
    state.lyrics = parsed.lines;
    state.lyricMeta = parsed.meta;
    state.current = index;
    state.active = -1;

    const title = song.title || parsed.meta.ti || 'Без названия';
    const artist = song.artist || parsed.meta.ar || 'Неизвестный исполнитель';

    el.audio.src = song.src;
    el.audio.load();

    el.npTitle.textContent = title;
    el.npArtist.textContent = artist;
    el.miniTitle.textContent = title;
    el.miniArtist.textContent = artist;
    paintCover(song, el.coverBig, el.coverBigImg, el.coverBigInit);
    paintCover(song, el.miniCover, el.miniCoverImg, el.miniCoverInit);

    el.seek.value = '0';
    el.seek.style.setProperty('--p', '0%');
    el.curTime.textContent = '0:00';
    el.durTime.textContent = song._dur ? formatTime(song._dur) : '0:00';

    renderLyrics();
    updateActiveLine(0);
    updatePlayState();
    updateMediaSession(song);

    document.title = `${title} — ${artist}`;
    writeStore('last', song.id);

    if (autoplay) play();
  }

  function play() {
    if (!state.songs.length) return;
    if (state.current < 0) loadSong(0, false);
    const promise = el.audio.play();
    if (promise && typeof promise.catch === 'function') promise.catch(() => {});
  }

  function pause() {
    el.audio.pause();
  }

  function togglePlay() {
    if (el.audio.paused) play();
    else pause();
  }

  function seekBy(seconds) {
    if (!Number.isFinite(el.audio.duration)) return;
    el.audio.currentTime = Math.min(el.audio.duration, Math.max(0, el.audio.currentTime + seconds));
    updateProgress();
    updateActiveLine();
  }

  function prev() {
    if (!state.songs.length) return;
    if (state.current <= 0 || el.audio.currentTime > 3) {
      el.audio.currentTime = 0;
      updateProgress();
      updateActiveLine(0);
      if (!state.playing) updatePlayState();
      return;
    }
    loadSong(state.current - 1, true);
  }

  function next(auto = false) {
    const total = state.songs.length;
    if (!total) return;

    if (state.shuffle && total > 1) {
      let index = state.current;
      while (index === state.current) index = Math.floor(Math.random() * total);
      loadSong(index, true);
      return;
    }
    if (state.shuffle && total === 1) {
      el.audio.currentTime = 0;
      play();
      return;
    }

    const target = state.current + 1;
    if (target < total) {
      loadSong(target, true);
      return;
    }
    if (state.repeat === 'all' || !auto) loadSong(0, true);
  }

  function renderShuffle() {
    el.btnShuffle.classList.toggle('is-on', state.shuffle);
    el.btnShuffle.setAttribute('aria-pressed', String(state.shuffle));
  }

  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    renderShuffle();
    writeStore('shuffle', state.shuffle ? '1' : '0');
  }

  function renderRepeat() {
    const on = state.repeat !== 'off';
    el.btnRepeat.classList.toggle('is-on', on);
    el.btnRepeat.classList.toggle('is-one', state.repeat === 'one');
    el.btnRepeat.setAttribute('aria-pressed', String(on));
    el.btnRepeat.setAttribute(
      'aria-label',
      state.repeat === 'off'
        ? 'Повтор выключен'
        : state.repeat === 'all'
          ? 'Повтор всех треков'
          : 'Повтор одного трека',
    );
  }

  function cycleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    renderRepeat();
    writeStore('repeat', state.repeat);
  }

  function applyVolume(value, save = true) {
    const volume = Math.min(1, Math.max(0, value));
    el.audio.volume = volume;
    const percent = Math.round(volume * 100);
    el.volume.value = String(percent);
    el.volume.style.setProperty('--p', percent + '%');
    el.btnMute.classList.toggle('is-muted', volume === 0);
    el.btnMute.setAttribute('aria-label', volume === 0 ? 'Включить звук' : 'Выключить звук');
    if (volume > 0) lastVolume = volume;
    if (save) writeStore('volume', String(volume));
  }

  function toggleMute() {
    if (el.audio.volume > 0) {
      lastVolume = el.audio.volume;
      applyVolume(0);
    } else {
      applyVolume(lastVolume || 0.8);
    }
  }

  function openLibrary(open) {
    el.sidebar.classList.toggle('is-open', open);
    document.body.classList.toggle('library-open', open);
    el.libToggle.setAttribute('aria-expanded', String(open));
  }

  function closeLibrary() {
    openLibrary(false);
  }

  function startTick() {
    if (rafId) return;
    const loop = () => {
      if (!state.seeking) {
        updateProgress();
        updateActiveLine();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  function stopTick() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    updateProgress();
    updateActiveLine();
  }

  function bindEvents() {
    el.btnPlay.addEventListener('click', togglePlay);
    el.btnPrev.addEventListener('click', prev);
    el.btnNext.addEventListener('click', () => next(false));
    el.btnShuffle.addEventListener('click', toggleShuffle);
    el.btnRepeat.addEventListener('click', cycleRepeat);
    el.btnMute.addEventListener('click', toggleMute);

    el.libToggle.addEventListener('click', () => {
      openLibrary(!el.sidebar.classList.contains('is-open'));
    });
    el.backdrop.addEventListener('click', closeLibrary);

    el.search.addEventListener('input', () => {
      state.query = el.search.value;
      renderLibrary();
    });

    el.seek.addEventListener('input', () => {
      state.seeking = true;
      const duration = el.audio.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      const value = Number(el.seek.value);
      const time = (value / 1000) * duration;
      el.curTime.textContent = formatTime(time);
      el.seek.style.setProperty('--p', (value / 10).toFixed(2) + '%');
      updateActiveLine(time);
    });

    el.seek.addEventListener('change', () => {
      const duration = el.audio.duration;
      if (Number.isFinite(duration) && duration > 0) {
        el.audio.currentTime = (Number(el.seek.value) / 1000) * duration;
      }
      state.seeking = false;
      updateProgress();
      updateActiveLine();
    });

    el.volume.addEventListener('input', () => {
      applyVolume(Number(el.volume.value) / 100);
    });

    el.audio.addEventListener('play', () => {
      state.playing = true;
      updatePlayState();
      startTick();
    });

    el.audio.addEventListener('pause', () => {
      state.playing = !el.audio.paused;
      updatePlayState();
      stopTick();
    });

    el.audio.addEventListener('ended', () => {
      if (state.repeat === 'one') {
        el.audio.currentTime = 0;
        play();
        return;
      }
      next(true);
    });

    el.audio.addEventListener('loadedmetadata', () => {
      const song = currentSong();
      if (song && Number.isFinite(el.audio.duration)) {
        song._dur = el.audio.duration;
        updateDurationLabel(song);
        el.durTime.textContent = formatTime(el.audio.duration);
      }
      updateProgress();
    });

    el.audio.addEventListener('durationchange', () => {
      if (Number.isFinite(el.audio.duration)) el.durTime.textContent = formatTime(el.audio.duration);
    });

    el.audio.addEventListener('timeupdate', () => {
      if (!state.playing) updateProgress();
      if (!state.seeking) updateActiveLine();
    });

    el.audio.addEventListener('seeked', () => {
      updateProgress();
      updateActiveLine();
    });

    el.lyrics.addEventListener(
      'wheel',
      () => {
        state.userScrollUntil = performance.now() + 3500;
      },
      { passive: true },
    );

    el.lyrics.addEventListener(
      'touchmove',
      () => {
        state.userScrollUntil = performance.now() + 3500;
      },
      { passive: true },
    );

    document.addEventListener('keydown', (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, select, button, [contenteditable="true"]')
      ) {
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        seekBy(5);
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        seekBy(-5);
      } else if (event.code === 'ArrowUp') {
        event.preventDefault();
        applyVolume(el.audio.volume + 0.05);
      } else if (event.code === 'ArrowDown') {
        event.preventDefault();
        applyVolume(el.audio.volume - 0.05);
      } else if (event.code === 'Escape') {
        closeLibrary();
      }
    });

    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      const safe = (name, handler) => {
        try {
          ms.setActionHandler(name, handler);
        } catch {
          /* не поддерживается */
        }
      };
      safe('play', play);
      safe('pause', pause);
      safe('previoustrack', prev);
      safe('nexttrack', () => next(false));
      safe('seekto', (details) => {
        if (details && typeof details.seekTime === 'number') {
          el.audio.currentTime = details.seekTime;
        }
      });
    }
  }

  function init() {
    const storedVolume = readStore('volume');
    applyVolume(storedVolume === null ? 1 : Number(storedVolume), false);

    state.shuffle = readStore('shuffle') === '1';
    renderShuffle();

    const storedRepeat = readStore('repeat');
    if (storedRepeat === 'all' || storedRepeat === 'one' || storedRepeat === 'off') {
      state.repeat = storedRepeat;
    }
    renderRepeat();

    el.songCount.textContent = state.songs.length ? String(state.songs.length) : '';
    renderLibrary();
    bindEvents();

    if (state.songs.length) {
      const lastId = readStore('last');
      let index = state.songs.findIndex((song) => song.id === lastId);
      if (index < 0) index = 0;
      loadSong(index, false);
    } else {
      paintCover(null, el.coverBig, el.coverBigImg, el.coverBigInit);
      paintCover(null, el.miniCover, el.miniCoverImg, el.miniCoverInit);
      showLyricsMessage('Пока тихо', 'Добавь аудиофайл в папку songs/ и выполни npm run build.');
    }

    primeDurations();
  }

  init();
})();
