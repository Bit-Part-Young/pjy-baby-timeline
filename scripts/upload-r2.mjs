import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  S3Client,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const useRaw = args.has('--raw');
const force = args.has('--force');

const SOURCE_DIR = path.join(ROOT, useRaw ? 'photos' : 'photos-web');
const IMAGE_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
};

async function main() {
  const {
    S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY,
    S3_ENDPOINT,
    S3_BUCKET_NAME,
    S3_REGION = 'auto',
    S3_PREFIX = '',
  } = process.env;

  if (!S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_ENDPOINT || !S3_BUCKET_NAME) {
    console.error(
      'Missing Cloudflare R2 env vars. Please configure .env (see .env.template) with S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_ENDPOINT, and S3_BUCKET_NAME.'
    );
    process.exit(1);
  }

  const client = new S3Client({
    region: S3_REGION,
    endpoint: S3_ENDPOINT,
    credentials: {
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
    },
  });

  const prefix = S3_PREFIX.replace(/^\/+/, '').replace(/\/+$/, '');
  const entries = await fs.readdir(SOURCE_DIR);
  const files = entries.filter((f) => {
    if (f.startsWith('.')) return false;
    return Boolean(IMAGE_MIME[path.extname(f).toLowerCase()]);
  });

  // Also check original ./photos/ mtime so taken-at metadata preserves real capture date
  const rawDir = path.join(ROOT, 'photos');
  const rawFiles = await fs.readdir(rawDir).catch(() => []);
  const rawByStem = new Map(
    rawFiles.map((f) => [path.basename(f, path.extname(f)), path.join(rawDir, f)])
  );

  let uploaded = 0;
  let skipped = 0;

  for (const filename of files) {
    const filePath = path.join(SOURCE_DIR, filename);
    const ext = path.extname(filename).toLowerCase();
    const stem = path.basename(filename, ext);
    const key = prefix ? `${prefix}/${filename}` : filename;

    if (!force) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: S3_BUCKET_NAME, Key: key }));
        console.log(`[Skip] ${key} (already in R2)`);
        skipped += 1;
        continue;
      } catch {
        // Object does not exist yet
      }
    }

    // Preserve original photo timestamp in custom metadata
    const statPath = rawByStem.get(stem) || filePath;
    const st = await fs.stat(statPath);
    const takenAt = new Date(Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs)).toISOString();

    const body = await fs.readFile(filePath);
    await client.send(
      new PutObjectCommand({
        Bucket: S3_BUCKET_NAME,
        Key: key,
        Body: body,
        ContentType: IMAGE_MIME[ext],
        CacheControl: 'public, max-age=31536000, immutable',
        Metadata: {
          'taken-at': takenAt,
        },
      })
    );
    console.log(`[Uploaded] ${key} (taken-at: ${takenAt})`);
    uploaded += 1;
  }

  console.log(`Done: ${uploaded} uploaded, ${skipped} skipped.`);
}

main().catch((err) => {
  console.error('[Upload] Failed:', err);
  process.exit(1);
});
