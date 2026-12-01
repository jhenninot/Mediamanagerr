import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { request, limiter } from './lib/http.js';

// Images TMDB servies par Mediamanagerr : le navigateur ne contacte jamais image.tmdb.org
// (bloqueurs, DNS filtrants, limites de débit…). Cache disque dans DATA_DIR/cache/tmdb.

const ORIGIN = (process.env.TMDB_IMAGE_BASE_URL || 'https://image.tmdb.org/t/p').replace(/\/+$/, '') + '/';
const SIZES = new Set(['w45', 'w92', 'w154', 'w185', 'w300', 'w342', 'h632', 'w500', 'w780', 'w1280', 'original']);
const FILE = /^[A-Za-z0-9_-]{5,64}\.(jpg|jpeg|png|svg|webp)$/;
const MAX_FILES = 4000;
const dir = () => path.join(config.dataDir, 'cache', 'tmdb');
const limit = limiter(6);
const inflight = new Map();
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp' };

export const validImage = (size, file) => SIZES.has(size) && FILE.test(file);
export const contentType = (file) => TYPES[file.split('.').pop().toLowerCase()] || 'application/octet-stream';

async function download(size, file) {
  for (let attempt = 0; ; attempt++) {
    const res = await limit(() => request(`${ORIGIN}${size}/${file}`, { headers: { Accept: 'image/*' }, raw: true, timeout: 20000 }));
    if (res.ok && /^image\//.test(res.headers.get('content-type') || '')) return Buffer.from(await res.arrayBuffer());
    res.body?.cancel().catch(() => {});
    // 429 / 5xx : on réessaie un peu plus tard ; 404 : l'image n'existe pas
    if (attempt >= 2 || (res.status < 500 && res.status !== 429)) {
      throw Object.assign(new Error(`image.tmdb.org a répondu ${res.status}`), { status: res.status === 404 ? 404 : 502 });
    }
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
}

let writes = 0;
async function prune() {
  try {
    const files = await fs.readdir(dir());
    if (files.length <= MAX_FILES) return;
    const stats = await Promise.all(files.map(async (f) => ({ f, t: (await fs.stat(path.join(dir(), f))).atimeMs })));
    stats.sort((a, b) => a.t - b.t);
    await Promise.all(stats.slice(0, files.length - MAX_FILES * 0.8).map((s) => fs.rm(path.join(dir(), s.f), { force: true })));
  } catch {
    /* nettoyage au mieux */
  }
}

/** Renvoie le contenu de l'image (cache disque, sinon téléchargement) */
export async function tmdbImage(size, file) {
  const local = path.join(dir(), `${size}_${file}`);
  try {
    return await fs.readFile(local);
  } catch {
    /* pas encore en cache */
  }
  const key = `${size}/${file}`;
  if (!inflight.has(key)) {
    inflight.set(
      key,
      download(size, file)
        .then(async (buf) => {
          await fs.mkdir(dir(), { recursive: true }).catch(() => {});
          await fs.writeFile(local, buf).catch(() => {});
          if (++writes % 200 === 0) prune();
          return buf;
        })
        .finally(() => inflight.delete(key)),
    );
  }
  return inflight.get(key);
}
