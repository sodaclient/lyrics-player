#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const songsDir = path.join(root, 'songs');
const coversDir = path.join(root, 'covers');
const outputFile = path.join(root, 'songs.js');

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.ogg', '.oga', '.opus', '.wav', '.flac', '.aac', '.weba']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif']);
const COVER_EXT_BY_CODEC = {
  mjpeg: '.jpg',
  jpeg: '.jpg',
  png: '.png',
  webp: '.webp',
  gif: '.gif',
  bmp: '.bmp',
  tiff: '.tiff',
};

function commandWorks(command, args) {
  try {
    return spawnSync(command, args, { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}

const hasFfmpeg = commandWorks('ffmpeg', ['-version']) && commandWorks('ffprobe', ['-version']);

function listFiles(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function slugify(value) {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'track';
}

function splitName(base) {
  const match = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (match) {
    return { artist: match[1].trim(), title: match[2].trim() };
  }
  return { artist: '', title: base.trim() };
}

function encodePath(...parts) {
  return parts.map((part) => encodeURIComponent(part)).join('/');
}

const files = listFiles(songsDir);
const coverFiles = listFiles(coversDir);

const audioFiles = files
  .filter((file) => AUDIO_EXT.has(path.extname(file).toLowerCase()))
  .sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));

function findCover(base, id) {
  const targets = new Set([base.toLowerCase(), id.toLowerCase()]);
  const isImage = (file) => IMAGE_EXT.has(path.extname(file).toLowerCase());
  const byName = (file) => targets.has(path.parse(file).name.toLowerCase());

  const inCovers = coverFiles.find((file) => isImage(file) && byName(file));
  if (inCovers) return encodePath('covers', inCovers);

  const inSongs = files.find((file) => isImage(file) && byName(file));
  if (inSongs) return encodePath('songs', inSongs);

  return '';
}

function readAt(fd, position, length) {
  const buffer = Buffer.alloc(length);
  const bytes = fs.readSync(fd, buffer, 0, length, position);
  return buffer.subarray(0, bytes);
}

function syncSafe(buffer, offset) {
  return (
    ((buffer[offset] & 0x7f) << 21) |
    ((buffer[offset + 1] & 0x7f) << 14) |
    ((buffer[offset + 2] & 0x7f) << 7) |
    (buffer[offset + 3] & 0x7f)
  );
}

function mimeToExt(mime) {
  if (mime === 'image/jpeg' || mime === 'image/jpg') return '.jpg';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/gif') return '.gif';
  if (mime === 'image/bmp') return '.bmp';
  return '';
}

function sniffImageExt(data) {
  if (data.length < 12) return '';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return '.jpg';
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return '.png';
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return '.gif';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  if (data[0] === 0x42 && data[1] === 0x4d) return '.bmp';
  return '';
}

function parseId3Picture(body, start, end) {
  let position = start;
  const encoding = body[position];
  position += 1;

  const mimeEnd = body.indexOf(0, position);
  if (mimeEnd < 0 || mimeEnd >= end) return null;
  const mime = body.toString('latin1', position, mimeEnd).toLowerCase();
  position = mimeEnd + 1;
  position += 1;

  if (encoding === 1 || encoding === 2) {
    let descriptionEnd = -1;
    for (let index = position; index + 1 < end; index += 2) {
      if (body[index] === 0 && body[index + 1] === 0) {
        descriptionEnd = index + 2;
        break;
      }
    }
    if (descriptionEnd < 0) return null;
    position = descriptionEnd;
  } else {
    const descriptionEnd = body.indexOf(0, position);
    if (descriptionEnd < 0 || descriptionEnd >= end) return null;
    position = descriptionEnd + 1;
  }

  const data = body.subarray(position, end);
  const ext = sniffImageExt(data) || mimeToExt(mime);
  if (!ext || data.length < 100) return null;
  return { data, ext };
}

function readId3Cover(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = readAt(fd, 0, 10);
    if (header.length < 10 || header.toString('latin1', 0, 3) !== 'ID3') return null;

    const version = header[3];
    if (version < 3 || version > 4) return null;

    const tagSize = syncSafe(header, 6);
    if (tagSize <= 0 || tagSize > 32 * 1024 * 1024) return null;

    const body = readAt(fd, 10, tagSize);
    const flags = header[5];
    let offset = 0;
    if (flags & 0x40) {
      offset = version === 4 ? syncSafe(body, 0) : 4 + body.readUInt32BE(0);
    }

    while (offset + 10 <= body.length) {
      const id = body.toString('latin1', offset, offset + 4);
      if (!/^[A-Za-z0-9]{4}$/.test(id)) break;

      const frameSize = version === 4 ? syncSafe(body, offset + 4) : body.readUInt32BE(offset + 4);
      if (!frameSize) break;

      const frameStart = offset + 10;
      const frameEnd = Math.min(frameStart + frameSize, body.length);
      if (id === 'APIC') {
        const cover = parseId3Picture(body, frameStart, frameEnd);
        if (cover) return cover;
      }
      offset = frameEnd;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

function parseFlacPicture(block) {
  try {
    let position = 4;
    const mimeLength = block.readUInt32BE(position);
    position += 4;
    const mime = block.toString('latin1', position, position + mimeLength).toLowerCase();
    position += mimeLength;
    const descriptionLength = block.readUInt32BE(position);
    position += 4 + descriptionLength;
    position += 16;
    const dataLength = block.readUInt32BE(position);
    position += 4;

    const data = block.subarray(position, position + dataLength);
    const ext = sniffImageExt(data) || mimeToExt(mime);
    if (!ext || data.length < 100) return null;
    return { data, ext };
  } catch {
    return null;
  }
}

function readFlacCover(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const first = readAt(fd, 0, 10);
    let position = 0;
    if (first.length >= 10 && first.toString('latin1', 0, 3) === 'ID3') {
      position = 10 + syncSafe(first, 6);
    }

    const marker = readAt(fd, position, 4);
    if (marker.toString('latin1', 0, 4) !== 'fLaC') return null;
    position += 4;

    while (true) {
      const header = readAt(fd, position, 4);
      if (header.length < 4) return null;
      const type = header[0] & 0x7f;
      const isLast = (header[0] & 0x80) !== 0;
      const length = (header[1] << 16) | (header[2] << 8) | header[3];
      position += 4;

      if (type === 6) {
        if (length > 32 * 1024 * 1024) return null;
        return parseFlacPicture(readAt(fd, position, length));
      }
      position += length;
      if (isLast) return null;
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

function saveCover(cover, id) {
  if (!cover) return '';
  fs.mkdirSync(coversDir, { recursive: true });
  const outName = `${id}${cover.ext}`;
  fs.writeFileSync(path.join(coversDir, outName), cover.data);
  return encodePath('covers', outName);
}

function extractEmbeddedCover(filePath, id) {
  const extension = path.extname(filePath).toLowerCase();

  if (extension === '.mp3') {
    const fromTag = saveCover(readId3Cover(filePath), id);
    if (fromTag) return fromTag;
  } else if (extension === '.flac') {
    const fromTag = saveCover(readFlacCover(filePath), id);
    if (fromTag) return fromTag;
  }

  if (!hasFfmpeg) return '';

  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name',
      '-of',
      'default=nw=1:nk=1',
      filePath,
    ],
    { encoding: 'utf8' },
  );
  if (probe.status !== 0) return '';

  const codec = String(probe.stdout || '')
    .trim()
    .split(/\r?\n/)[0]
    .trim()
    .toLowerCase();
  const ext = COVER_EXT_BY_CODEC[codec];
  if (!ext) return '';

  fs.mkdirSync(coversDir, { recursive: true });
  const outName = `${id}${ext}`;
  const outPath = path.join(coversDir, outName);

  const result = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-y', '-i', filePath, '-map', '0:v:0', '-an', '-c:v', 'copy', outPath],
    { stdio: 'ignore' },
  );

  if (result.status !== 0 || !fs.existsSync(outPath)) {
    try {
      fs.rmSync(outPath, { force: true });
    } catch {
      /* ignore */
    }
    return '';
  }
  return encodePath('covers', outName);
}

function findLyrics(base) {
  const target = base.toLowerCase();
  const lrc = files.find(
    (file) => path.extname(file).toLowerCase() === '.lrc' && path.parse(file).name.toLowerCase() === target,
  );
  if (!lrc) return '';
  try {
    return fs.readFileSync(path.join(songsDir, lrc), 'utf8');
  } catch {
    return '';
  }
}

const usedIds = new Set();
let extractedCovers = 0;

const songs = audioFiles.map((file) => {
  const base = path.parse(file).name;
  const { artist, title } = splitName(base);

  let id = slugify(base);
  let suffix = 2;
  while (usedIds.has(id)) id = `${slugify(base)}-${suffix++}`;
  usedIds.add(id);

  let cover = findCover(base, id);
  if (!cover) {
    cover = extractEmbeddedCover(path.join(songsDir, file), id);
    if (cover) extractedCovers += 1;
  }

  return {
    id,
    title,
    artist,
    src: encodePath('songs', file),
    cover,
    lrc: findLyrics(base),
  };
});

const banner = '/* Автогенерируется командой "npm run build" из папки songs/. Не редактируй вручную. */\n';
fs.writeFileSync(outputFile, `${banner}window.SONGS_DATA = ${JSON.stringify(songs, null, 2)};\n`, 'utf8');

const big = [];
for (const file of audioFiles) {
  try {
    const { size } = fs.statSync(path.join(songsDir, file));
    if (size > 90 * 1024 * 1024) big.push(`${file} (${(size / 1024 / 1024).toFixed(0)} МБ)`);
  } catch {
    /* ignore */
  }
}

console.log(`Готово: ${songs.length} трек(ов) записано в songs.js`);
console.log(`С текстами (.lrc): ${songs.filter((song) => song.lrc).length}`);
console.log(`С обложками: ${songs.filter((song) => song.cover).length}`);
if (extractedCovers) console.log(`Вытащено из тегов: ${extractedCovers}`);
if (!hasFfmpeg && songs.some((song) => !song.cover)) {
  console.log('ffmpeg не найден — обложки из тегов не извлекаются, используются только файлы из covers/.');
}
if (songs.length === 0) {
  console.log('Папка songs/ пуста. Добавь аудиофайлы вида "Исполнитель - Название.mp3".');
}
if (big.length) {
  console.log('\nВнимание, GitHub не любит файлы больше 100 МБ:');
  for (const item of big) console.log(`  - ${item}`);
}
