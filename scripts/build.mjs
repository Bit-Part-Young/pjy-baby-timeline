import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import exifr from 'exifr';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'data');
const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
const LOCAL_TIMELINE_FILE = path.join(DATA_DIR, 'timeline.json');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif']);
const TIMEZONE = process.env.TIMELINE_TZ || 'Asia/Shanghai';

function formatInTimezone(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hh = map.hour === '24' ? '00' : map.hour;
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${hh}:${map.minute}`,
    timestamp: `${map.year}-${map.month}-${map.day}T${hh}:${map.minute}:${map.second}`,
  };
}

function parseDateFromFilename(filename) {
  const m = filename.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const numM = Number(mo);
  const numD = Number(d);
  if (numM < 1 || numM > 12 || numD < 1 || numD > 31) return null;
  return `${y}-${mo}-${d}`;
}

/**
 * Lightweight image dimension reader for JPEG / PNG / WebP from first 64KB buffer.
 */
function readDimensionsFromBuffer(buf) {
  if (!buf || buf.length < 24) return { width: 0, height: 0 };

  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }

  // WebP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + buf.readUIntLE(24, 3);
      const height = 1 + buf.readUIntLE(27, 3);
      return { width, height };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9) continue;
      if (offset + 2 > buf.length) break;
      const size = buf.readUInt16BE(offset);
      const isSOF =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSOF && offset + 7 < buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        return { width, height };
      }
      offset += size;
    }
  }

  return { width: 0, height: 0 };
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function buildPublicUrl(customDomain, key) {
  const base = customDomain.replace(/\/+$/, '');
  const encodedKey = key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${base}/${encodedKey}`;
}

async function loadNotes() {
  try {
    const raw = await fs.readFile(NOTES_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {
      babyName: 'Baby',
      title: 'Baby’s Log',
      subtitle: '成长手记',
      birthDate: '2026-09-08',
      days: {},
    };
  }
}

async function buildTimelineFromR2(notes) {
  const {
    S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY,
    S3_ENDPOINT,
    S3_BUCKET_NAME,
    S3_REGION = 'auto',
    S3_PREFIX = '',
    S3_CUSTOM_DOMAIN = '',
  } = process.env;

  if (!S3_CUSTOM_DOMAIN) {
    throw new Error('Missing S3_CUSTOM_DOMAIN (e.g. https://pub-xxxx.r2.dev or your R2 custom domain).');
  }

  const client = new S3Client({
    region: S3_REGION,
    endpoint: S3_ENDPOINT,
    credentials: {
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
    },
  });

  const prefix = S3_PREFIX.replace(/^\/+/, '');
  const objects = [];
  let continuationToken;

  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: S3_BUCKET_NAME,
        Prefix: prefix || undefined,
        ContinuationToken: continuationToken,
      })
    );
    for (const item of res.Contents || []) {
      if (!item.Key || item.Key.endsWith('/')) continue;
      const ext = path.extname(item.Key).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      objects.push(item);
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  console.log(`[R2] Found ${objects.length} photo(s) in bucket "${S3_BUCKET_NAME}" (prefix: "${prefix || '/'}")`);

  const grouped = new Map();
  const concurrency = 8;

  for (let i = 0; i < objects.length; i += concurrency) {
    const batch = objects.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (obj) => {
        const key = obj.Key;
        const filename = path.basename(key);
        const id = path.basename(key, path.extname(key));
        const url = buildPublicUrl(S3_CUSTOM_DOMAIN, key);

        let exifData = null;
        let headBuf = null;
        let takenAtMeta = null;

        try {
          const getRes = await client.send(
            new GetObjectCommand({
              Bucket: S3_BUCKET_NAME,
              Key: key,
              Range: 'bytes=0-65535',
            })
          );
          takenAtMeta = getRes.Metadata?.['taken-at'] || null;
          headBuf = await streamToBuffer(getRes.Body);
          exifData = await exifr.parse(headBuf, [
            'DateTimeOriginal',
            'CreateDate',
            'ModifyDate',
            'ExifImageWidth',
            'ExifImageHeight',
            'Orientation',
          ]);
        } catch (err) {
          console.warn(`[R2] Metadata read skipped for ${filename}:`, err.message);
        }

        // Priority: EXIF DateTimeOriginal/CreateDate -> custom R2 metadata -> filename date -> R2 LastModified
        let dt =
          exifData?.DateTimeOriginal ||
          exifData?.CreateDate ||
          (takenAtMeta ? new Date(takenAtMeta) : null) ||
          null;

        let formatted;
        if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
          formatted = formatInTimezone(dt);
        } else {
          const nameDate = parseDateFromFilename(filename);
          const fallback = obj.LastModified ? formatInTimezone(obj.LastModified) : formatInTimezone(new Date());
          formatted = nameDate
            ? { date: nameDate, time: fallback.time, timestamp: `${nameDate}T${fallback.time}:00` }
            : fallback;
        }

        const headerDims = readDimensionsFromBuffer(headBuf);
        let width = headerDims.width || exifData?.ExifImageWidth || 1200;
        let height = headerDims.height || exifData?.ExifImageHeight || 900;

        // Swap dimensions if EXIF orientation rotates 90/270 degrees
        if ([5, 6, 7, 8].includes(exifData?.Orientation) && width > height) {
          [width, height] = [height, width];
        }

        const photo = {
          id,
          src: url,
          original: url,
          filename,
          date: formatted.date,
          time: formatted.time,
          timestamp: formatted.timestamp,
          width,
          height,
        };

        if (!grouped.has(formatted.date)) grouped.set(formatted.date, []);
        grouped.get(formatted.date).push(photo);
      })
    );
  }

  // Include milestone-only dates from notes.json even if photos haven't been uploaded yet
  for (const [dateStr, dayMeta] of Object.entries(notes.days || {})) {
    if (dayMeta?.milestone && !grouped.has(dateStr)) {
      grouped.set(dateStr, []);
    }
  }

  const sortedDates = Array.from(grouped.keys()).sort((a, b) => b.localeCompare(a));
  const birthDate = notes.birthDate || sortedDates[sortedDates.length - 1] || '2026-09-08';

  const days = sortedDates.map((dateStr) => {
    const photos = grouped
      .get(dateStr)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const dayMeta = notes.days?.[dateStr] || {};
    const captionsMap = dayMeta.captions || {};

    photos.forEach((p) => {
      if (captionsMap[p.filename]) p.caption = captionsMap[p.filename];
    });

    const entry = {
      date: dateStr,
      title: dayMeta.title || `${dateStr.replace(/-/g, '.')} 的瞬间`,
      note: dayMeta.note || '',
      highlight: dayMeta.highlight || '',
      photos,
    };
    if (dayMeta.milestone) {
      entry.milestone = dayMeta.milestone;
    }
    return entry;
  });

  return {
    babyName: notes.babyName || 'Baby',
    title: notes.title || 'Baby’s Log',
    subtitle: notes.subtitle || '成长手记',
    birthDate,
    days,
  };
}

async function copyStaticAssets() {
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(DIST_DIR, 'data'), { recursive: true });

  for (const file of ['index.html', 'styles.css', 'app.js']) {
    await fs.copyFile(path.join(ROOT, file), path.join(DIST_DIR, file));
  }
}

async function main() {
  await copyStaticAssets();
  const notes = await loadNotes();

  const hasR2 = Boolean(
    process.env.S3_BUCKET_NAME &&
      process.env.S3_ACCESS_KEY_ID &&
      process.env.S3_SECRET_ACCESS_KEY &&
      process.env.S3_ENDPOINT
  );

  if (hasR2) {
    const timeline = await buildTimelineFromR2(notes);
    const json = JSON.stringify(timeline, null, 2) + '\n';
    await fs.writeFile(path.join(DIST_DIR, 'data', 'timeline.json'), json, 'utf-8');
    console.log(
      `[Build] Generated dist/data/timeline.json from Cloudflare R2 (${timeline.days.length} day(s)).`
    );
  } else {
    console.log('[Build] S3/R2 env vars not set — using local data/timeline.json and photos-web/ fallback.');
    try {
      await fs.copyFile(LOCAL_TIMELINE_FILE, path.join(DIST_DIR, 'data', 'timeline.json'));
    } catch {
      const empty = {
        babyName: notes.babyName || 'Baby',
        title: notes.title || 'Baby’s Log',
        subtitle: notes.subtitle || '成长手记',
        birthDate: notes.birthDate || '2026-09-08',
        days: [],
      };
      await fs.writeFile(
        path.join(DIST_DIR, 'data', 'timeline.json'),
        JSON.stringify(empty, null, 2) + '\n',
        'utf-8'
      );
    }

    const webPhotosDir = path.join(ROOT, 'photos-web');
    try {
      await fs.cp(webPhotosDir, path.join(DIST_DIR, 'photos-web'), { recursive: true });
    } catch {
      // No local photos-web directory present
    }
  }

  console.log('[Build] Output ready in ./dist');
}

main().catch((err) => {
  console.error('[Build] Failed:', err);
  process.exit(1);
});
