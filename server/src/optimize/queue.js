/**
 * File d'attente des conversions : programmation (plage horaire), pause quand
 * quelqu'un regarde sur Jellyfin, vérification, remplacement et retour arrière.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, isConfigured } from '../config.js';
import { readJson, writeJson } from '../lib/jsonfile.js';
import { request } from '../lib/http.js';
import { radarr } from '../services/radarr.js';
import { sonarr } from '../services/sonarr.js';
import { probe, detectEncoders, pickEncoder, buildArgs, spawnFfmpeg, frame, estimate } from './engine.js';
import { findFile, localPath, diskSpace, invalidateScan } from './scan.js';

const FILE = 'optimize.json';
const TICK = 20e3;
const ACTIVE = new Set(['running', 'paused']);
const FINAL = new Set(['done', 'failed', 'cancelled', 'reverted', 'skipped']);

let state = readJson(FILE, { jobs: [] });
// Au redémarrage, une conversion interrompue repart de zéro
for (const j of state.jobs) {
  if (ACTIVE.has(j.status)) {
    j.status = 'queued';
    j.progress = null;
    j.note = 'Reprise après redémarrage';
  }
}
let saveTimer = null;
const save = (now = false) => {
  clearTimeout(saveTimer);
  if (now) return writeJson(FILE, state);
  saveTimer = setTimeout(() => writeJson(FILE, state), 2000);
};

let current = null; // { job, child, tmp }
let watchers = { watching: false, checkedAt: 0, who: [] };

const jobById = (id) => state.jobs.find((j) => j.id === id);
const err400 = (msg) => Object.assign(new Error(msg), { status: 400 });

export const DEFAULT_OPTS = { codec: 'hevc', height: 0, quality: 'balanced', hdr: 'keep', audio: 'copy', subs: 'all' };

export function cleanOpts(o = {}) {
  const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
  return {
    codec: pick(o.codec, ['hevc', 'h264', 'av1'], 'hevc'),
    height: pick(Number(o.height) || 0, [0, 2160, 1080, 720, 480], 0),
    quality: pick(o.quality, ['compact', 'balanced', 'high'], 'balanced'),
    hdr: pick(o.hdr, ['keep', 'sdr'], 'keep'),
    audio: pick(o.audio, ['copy', 'frvo', 'aac'], 'copy'),
    subs: pick(o.subs, ['all', 'fr', 'none'], 'all'),
  };
}

// ─── Plage horaire ───

const toMin = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function windowInfo(now = new Date()) {
  const o = config.optimize;
  if (o.anytime) return { anytime: true, open: true, label: 'à toute heure' };
  const a = toMin(o.windowStart) ?? 60;
  const b = toMin(o.windowEnd) ?? 420;
  const m = now.getHours() * 60 + now.getMinutes();
  const open = a === b ? true : a < b ? m >= a && m < b : m >= a || m < b;
  const fmt = (x) => `${Math.floor(x / 60)} h${x % 60 ? String(x % 60).padStart(2, '0') : ''}`;
  // prochaine ouverture
  const next = new Date(now);
  next.setSeconds(0, 0);
  next.setHours(Math.floor(a / 60), a % 60);
  if (next <= now) next.setDate(next.getDate() + 1);
  return { anytime: false, open, start: o.windowStart || '01:00', end: o.windowEnd || '07:00', label: `de ${fmt(a)} à ${fmt(b)}`, nextStart: open ? null : next.toISOString() };
}

// ─── Lecture en cours sur Jellyfin ───

async function checkWatching() {
  if (!config.optimize.pauseWhenWatching || !config.jellyfin.apiKey || !isConfigured.jellyfin()) {
    watchers = { watching: false, checkedAt: Date.now(), who: [], unavailable: !config.jellyfin.apiKey };
    return watchers;
  }
  if (Date.now() - watchers.checkedAt < 15e3) return watchers;
  try {
    const sessions = await request(`${config.jellyfin.url}/Sessions?activeWithinSeconds=120`, {
      headers: { Authorization: `MediaBrowser Client="Mediamanagerr", Device="Mediamanagerr", DeviceId="mediamanagerr-server", Version="1.0.0", Token="${config.jellyfin.apiKey}"` },
      timeout: 8000,
    });
    const who = sessions.filter((s) => s.NowPlayingItem && !s.PlayState?.IsPaused).map((s) => `${s.UserName || '?'} : ${s.NowPlayingItem.Name}`);
    watchers = { watching: who.length > 0, checkedAt: Date.now(), who };
  } catch {
    watchers = { watching: false, checkedAt: Date.now(), who: [], error: true };
  }
  return watchers;
}

// ─── Fichiers ───

function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

const rm = (p) => {
  try {
    if (p) fs.unlinkSync(p);
  } catch {
    /* déjà supprimé */
  }
};

/** Vérifie que le fichier et son dossier sont accessibles en écriture */
export function checkAccess(p) {
  if (!p) return 'chemin inconnu';
  if (!fs.existsSync(p)) return `fichier introuvable dans le conteneur : ${p} (montez le dossier des médias, ou réglez la correspondance des dossiers)`;
  try {
    fs.accessSync(path.dirname(p), fs.constants.W_OK);
    fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK);
  } catch {
    return `pas de droit d'écriture sur ${path.dirname(p)} (montez le dossier en lecture-écriture, et vérifiez l'utilisateur du conteneur)`;
  }
  return null;
}

/** Vérifie qu'un dossier de médias est visible et modifiable */
export function checkFolder(p) {
  if (!fs.existsSync(p)) return `${p} introuvable dans le conteneur (montez-le, ou réglez la correspondance)`;
  try {
    fs.accessSync(p, fs.constants.W_OK);
  } catch {
    return `${p} en lecture seule pour le conteneur`;
  }
  return null;
}

function tmpPathFor(job, src) {
  const dir = config.optimize.workDir || path.dirname(src);
  // préfixe « . » : fichier caché, ignoré par Jellyfin / Sonarr / Radarr pendant l'encodage
  return path.join(dir, config.optimize.workDir ? `mm-${job.id}.mkv` : `.${path.parse(src).name}.mm-${job.id}.mkv`);
}

async function rescan(job) {
  try {
    if (job.type === 'movie') await radarr.client.command('RescanMovie', { movieId: job.arrId });
    else await sonarr.client.command('RescanSeries', { seriesId: job.arrId });
  } catch (e) {
    job.note = `Rafraîchissement ${job.type === 'movie' ? 'Radarr' : 'Sonarr'} impossible : ${e.message}`;
  }
  if (config.jellyfin.apiKey && isConfigured.jellyfin()) {
    request(`${config.jellyfin.url}/Library/Refresh`, {
      method: 'POST',
      headers: { Authorization: `MediaBrowser Client="Mediamanagerr", Device="Mediamanagerr", DeviceId="mediamanagerr-server", Version="1.0.0", Token="${config.jellyfin.apiKey}"` },
    }).catch(() => {});
  }
  invalidateScan();
}

/** Met à jour la résolution et le codec écrits dans le nom du fichier (ex. 2160p.x264 → 1080p.x265) */
export function renameTokens(name, opts, scaled, video) {
  let n = name;
  if (scaled && video?.width) {
    const cls = video.width >= 3200 ? '2160p' : video.width >= 1700 ? '1080p' : video.width >= 1100 ? '720p' : '480p';
    n = n.replace(/\b(2160p|1080p|720p|4K|UHD)\b/i, cls);
  }
  const codec = { hevc: 'x265', h264: 'x264', av1: 'AV1' }[opts.codec];
  n = n.replace(/\b(x264|x265|h\.?264|h\.?265|hevc|avc|av1|xvid|divx|vc-?1)\b/i, codec);
  return n;
}

// ─── Exécution d'une conversion ───

/** Essais successifs : GPU complet, GPU avec décodage processeur, puis processeur */
function attempts(enc, codec, needTenBit = false) {
  // HDR gardé en H.265 / AV1 = 10 bits : inutile d'essayer un GPU qui ne sait pas l'encoder
  if (needTenBit && enc.vaapi && !enc.vaapi.tenBit) enc = { ...enc, vaapi: null };
  const main = pickEncoder(enc, codec);
  if (!main) return [];
  const list = main === 'vaapi' ? [['vaapi', 'hw'], ['vaapi', 'upload']] : [[main, 'hw']];
  if (main !== 'cpu' && pickEncoder({ ...enc, vaapi: null, nvenc: null }, codec) === 'cpu') list.push(['cpu', 'cpu']);
  return list;
}

const ENC_LABEL = { vaapi: 'GPU (VAAPI)', nvenc: 'NVIDIA', cpu: 'processeur' };

async function runJob(job) {
  const src = job.localPath;
  const problem = checkAccess(src);
  if (problem) throw new Error(problem);
  const info = await probe(src);
  if (!info.video) throw new Error('aucune piste vidéo trouvée');
  info.videoKbps = job.src?.videoKbps || Math.round((info.bitrate / 1000) * 0.85);
  job.duration = info.duration;

  const enc = await detectEncoders();
  if (enc.error) throw new Error(enc.error);
  const tries = attempts(enc, job.opts.codec, !!info.video.hdr && job.opts.hdr !== 'sdr' && job.opts.codec !== 'h264');
  if (!tries.length) throw new Error(`aucun encodeur disponible pour ${job.opts.codec}`);

  const tmp = tmpPathFor(job, src);
  const space = diskSpace(path.dirname(tmp));
  const need = (job.estSize || info.size * 0.5) * 1.1;
  if (space && space.free < need) throw new Error(`espace disque insuffisant dans ${space.path} (${Math.round(space.free / 1e9)} Go libres)`);

  let lastErr;
  let built = null;
  for (const [encoder, mode] of tries) {
    built = buildArgs({ input: src, output: tmp, info, opts: job.opts, encoder, enc, mode });
    job.encoder = ENC_LABEL[encoder];
    job.startedAt = new Date().toISOString();
    job.progress = { pct: 0 };
    const started = Date.now();
    const { child, done } = spawnFfmpeg(built.args, (p) => {
      const pct = info.duration ? Math.min(99.9, (100 * p.seconds) / info.duration) : 0;
      const elapsed = (Date.now() - started) / 1000;
      job.progress = {
        pct: Math.round(pct * 10) / 10,
        fps: Math.round(p.fps || 0),
        speed: p.speed || null,
        size: p.size || null,
        // vitesse instantanée d'ffmpeg (insensible aux pauses), sinon moyenne depuis le début
        eta: p.speed > 0 ? Math.round((info.duration - p.seconds) / p.speed) : pct > 0.5 ? Math.round((elapsed * (100 - pct)) / pct) : null,
      };
      save();
    });
    current = { job, child, tmp };
    try {
      await done;
      lastErr = null;
      Object.assign(job, { expected: built.expected });
      break;
    } catch (e) {
      lastErr = e;
      rm(tmp);
      if (job.status === 'cancelled' || current?.cancelled) throw Object.assign(new Error('annulée'), { cancelled: true });
      console.warn(`[optimize] ${job.title} : échec avec ${encoder}/${mode} (${e.message}), essai suivant`);
    } finally {
      current = { ...current, child: null };
    }
  }
  if (lastErr) throw lastErr;

  // Vérification du fichier produit
  job.status = 'running';
  job.progress = { pct: 100, step: 'Vérification…' };
  const out = await probe(tmp).catch(() => null);
  const fail = (msg) => {
    rm(tmp);
    throw new Error(`vérification échouée : ${msg} (original conservé)`);
  };
  if (!out?.video) fail('pas de piste vidéo');
  if (Math.abs(out.duration - info.duration) > Math.max(2, info.duration * 0.01)) fail(`durée ${Math.round(out.duration)} s au lieu de ${Math.round(info.duration)} s`);
  if (out.audio.length !== job.expected.audio) fail(`${out.audio.length} piste(s) audio au lieu de ${job.expected.audio}`);
  const outSize = fs.statSync(tmp).size;
  if (outSize >= info.size * 0.97) {
    rm(tmp);
    job.status = 'skipped';
    job.outSize = outSize;
    job.note = 'Aucun gain : le fichier converti était aussi gros que l’original, qui est conservé.';
    return;
  }

  // Remplacement : l'original est renommé (.mmbak) et gardé quelques jours
  const st = fs.statSync(src);
  const finalPath = path.join(path.dirname(src), `${renameTokens(path.parse(src).name, job.opts, built?.scaleW, out.video)}.mkv`);
  if (finalPath !== src && fs.existsSync(finalPath)) fail(`${path.basename(finalPath)} existe déjà`);
  const backup = `${src}.mmbak`;
  fs.renameSync(src, backup);
  try {
    moveFile(tmp, finalPath);
  } catch (e) {
    fs.renameSync(backup, src);
    rm(tmp);
    throw new Error(`remplacement impossible : ${e.message} (original remis en place)`);
  }
  try {
    fs.chownSync(finalPath, st.uid, st.gid);
  } catch {
    /* pas root : le fichier appartient à l'utilisateur du conteneur */
  }
  try {
    fs.chmodSync(finalPath, st.mode & 0o777);
  } catch {
    /* ignoré */
  }
  // chemin tel que Sonarr / Radarr le verront : sert à reconnaître les fichiers déjà optimisés
  const outArrPath = path.join(path.dirname(job.path), path.basename(finalPath));
  job.progress = null;
  Object.assign(job, { status: 'done', outSize, outPath: finalPath, outArrPath, backupPath: backup, srcSize: info.size });
  await rescan(job);
}

async function start(job) {
  job.status = 'running';
  job.error = null;
  job.note = null;
  job.pauseReason = null;
  save(true);
  console.log(`[optimize] début : ${job.title} ${job.label || ''}`);
  try {
    await runJob(job);
    if (job.status === 'running') job.status = 'done';
  } catch (e) {
    if (e.cancelled || job.status === 'cancelled') {
      job.status = 'cancelled';
    } else {
      job.status = 'failed';
      job.error = e.message;
      console.error(`[optimize] échec : ${job.title} : ${e.message}`);
    }
    if (current?.tmp) rm(current.tmp);
  } finally {
    job.finishedAt = new Date().toISOString();
    if (job.status !== 'done') job.progress = null;
    current = null;
    save(true);
  }
}

// ─── Boucle de surveillance ───

function setPaused(reason) {
  const c = current;
  if (!c?.child) return;
  if (reason && c.job.status !== 'paused') {
    c.child.kill('SIGSTOP');
    c.job.status = 'paused';
    c.job.pauseReason = reason;
    save();
  } else if (!reason && c.job.status === 'paused') {
    c.child.kill('SIGCONT');
    c.job.status = 'running';
    c.job.pauseReason = null;
    save();
  }
}

function cleanupBackups() {
  const days = Number(config.optimize.keepDays ?? 7);
  const limit = Date.now() - days * 86400e3;
  let changed = false;
  for (const j of state.jobs) {
    if (j.status === 'done' && j.backupPath && !j.backupGone && Date.parse(j.finishedAt) < limit) {
      rm(j.backupPath);
      j.backupGone = true;
      changed = true;
    }
  }
  // historique limité
  const finals = state.jobs.filter((j) => FINAL.has(j.status));
  if (finals.length > 400) {
    const drop = new Set(finals.slice(0, finals.length - 400).map((j) => j.id));
    state.jobs = state.jobs.filter((j) => !drop.has(j.id) || (j.status === 'done' && !j.backupGone));
    changed = true;
  }
  if (changed) save();
}

let ticking = false;
export async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    cleanupBackups();
    const win = windowInfo();
    const w = await checkWatching();
    if (current?.child) {
      const j = current.job;
      if (j.pauseReason === 'manual') return;
      const reason = w.watching ? 'watching' : !win.open && !j.forced ? 'window' : !config.optimize.enabled && !j.forced ? 'disabled' : null;
      setPaused(reason);
      return;
    }
    if (current) return;
    const next = state.jobs.find((j) => j.status === 'queued' && j.forced) || state.jobs.find((j) => j.status === 'queued');
    if (!next) return;
    if (!next.forced && (!config.optimize.enabled || !win.open)) return;
    if (w.watching) return;
    start(next);
  } finally {
    ticking = false;
  }
}

let timer = null;
export function startWorker() {
  if (timer) return;
  timer = setInterval(() => tick().catch((e) => console.error('[optimize]', e.message)), TICK);
  timer.unref?.();
  setTimeout(() => tick().catch(() => {}), 3000).unref?.();
}

// ─── API ───

export async function status() {
  const enc = await detectEncoders();
  const root = config.radarr.rootFolder || config.sonarr.rootFolder;
  const firstRoot = root ? localPath(root) : state.jobs.at(-1)?.localPath ? path.dirname(path.dirname(state.jobs.at(-1).localPath)) : '/';
  return {
    enabled: !!config.optimize.enabled,
    window: windowInfo(),
    watching: watchers,
    encoders: enc,
    encoder: config.optimize.encoder || 'auto',
    keepDays: Number(config.optimize.keepDays ?? 7),
    disk: diskSpace(firstRoot),
    jobs: state.jobs.slice(-200).map(publicJob).reverse(),
  };
}

function publicJob(j) {
  const { localPath: _l, ...rest } = j;
  return rest;
}

export async function enqueue(entries, { forced = false } = {}) {
  if (!Array.isArray(entries) || !entries.length) throw err400('rien à convertir');
  const added = [];
  for (const e of entries.slice(0, 500)) {
    const key = String(e.key || '');
    if (state.jobs.some((j) => j.key === key && (j.status === 'queued' || ACTIVE.has(j.status)))) continue;
    const f = await findFile(key);
    if (!f) continue;
    const opts = cleanOpts(e.opts);
    const job = {
      id: crypto.randomBytes(6).toString('hex'),
      key,
      type: f.type,
      arrId: f.arrId,
      fileId: f.fileId,
      title: f.title,
      label: f.label,
      season: f.season ?? null,
      episode: f.episode ?? null,
      poster: f.poster,
      path: f.path,
      localPath: localPath(f.path),
      srcSize: f.size,
      src: { codec: f.codec, resClass: f.resClass, hdr: f.hdr, videoKbps: f.videoKbps, width: f.width, height: f.height },
      opts,
      estSize: estimate(opts, f),
      status: 'queued',
      forced,
      createdAt: new Date().toISOString(),
    };
    state.jobs.push(job);
    added.push(job.id);
  }
  save(true);
  if (forced) setTimeout(() => tick().catch(() => {}), 100);
  return { added: added.length };
}

export async function jobAction(id, action) {
  const j = jobById(id);
  if (!j) throw Object.assign(new Error('conversion introuvable'), { status: 404 });
  const isCurrent = current?.job === j;
  switch (action) {
    case 'cancel':
      if (j.status === 'queued') j.status = 'cancelled';
      else if (isCurrent) {
        j.status = 'cancelled';
        current.cancelled = true;
        current.child?.kill('SIGCONT');
        current.child?.kill('SIGKILL');
      } else throw err400('cette conversion ne peut plus être annulée');
      break;
    case 'pause':
      if (!isCurrent) throw err400("cette conversion n'est pas en cours");
      setPaused('manual');
      break;
    case 'resume':
      if (!isCurrent) throw err400("cette conversion n'est pas en cours");
      current.job.pauseReason = null;
      setPaused(null);
      break;
    case 'start': // lancer maintenant, sans attendre la plage horaire
      if (j.status !== 'queued') throw err400("cette conversion n'est pas en attente");
      j.forced = true;
      // en tête de file
      state.jobs = [j, ...state.jobs.filter((x) => x !== j)];
      setTimeout(() => tick().catch(() => {}), 100);
      break;
    case 'retry':
      if (!['failed', 'cancelled'].includes(j.status)) throw err400('seule une conversion échouée ou annulée peut être relancée');
      Object.assign(j, { status: 'queued', error: null, progress: null, note: null, finishedAt: null });
      break;
    case 'revert': {
      if (j.status !== 'done') throw err400('seule une conversion terminée peut être annulée');
      if (j.backupGone || !fs.existsSync(j.backupPath)) throw err400("l'original n'est plus disponible");
      const original = j.backupPath.replace(/\.mmbak$/, '');
      if (j.outPath && j.outPath !== j.backupPath) rm(j.outPath);
      fs.renameSync(j.backupPath, original);
      j.status = 'reverted';
      j.note = 'Original remis en place';
      await rescan(j);
      break;
    }
    case 'remove':
      if (!FINAL.has(j.status)) throw err400("terminez ou annulez d'abord cette conversion");
      if (j.status === 'done' && j.backupPath && !j.backupGone) {
        rm(j.backupPath); // supprimer de l'historique = confirmer la conversion
      }
      state.jobs = state.jobs.filter((x) => x !== j);
      break;
    default:
      throw err400('action inconnue');
  }
  save(true);
  return publicJob(j);
}

/** Vide l'historique (les originaux encore gardés restent récupérables) */
export function clearFinished() {
  state.jobs = state.jobs.filter((j) => !FINAL.has(j.status) || (j.status === 'done' && !j.backupGone));
  save(true);
}

// ─── Aperçu ───

const PREVIEW_LEN = 20;
let previewBusy = false;
const previewDir = () => path.resolve(config.dataDir, 'cache', 'optimize');

export async function preview(key, rawOpts) {
  if (previewBusy) throw err400('un aperçu est déjà en cours');
  previewBusy = true;
  try {
    const f = await findFile(String(key));
    if (!f) throw err400('fichier introuvable');
    const src = localPath(f.path);
    if (!fs.existsSync(src)) throw err400(`fichier introuvable dans le conteneur : ${src}`);
    const opts = cleanOpts(rawOpts);
    const info = await probe(src);
    if (!info.video) throw err400('aucune piste vidéo');
    info.videoKbps = f.videoKbps || Math.round((info.bitrate / 1000) * 0.85);
    const enc = await detectEncoders();
    if (enc.error) throw err400(enc.error);
    const dir = previewDir();
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) {
      const p = path.join(dir, n);
      if (Date.now() - fs.statSync(p).mtimeMs > 3600e3) rm(p);
    }
    const id = crypto.randomBytes(6).toString('hex');
    const tmp = path.join(dir, `${id}.mkv`);
    const seek = Math.max(0, Math.floor(info.duration * 0.25));
    let used = null;
    const started = Date.now();
    let lastErr;
    for (const [encoder, mode] of attempts(enc, opts.codec, !!info.video.hdr && opts.hdr !== 'sdr' && opts.codec !== 'h264')) {
      const built = buildArgs({ input: src, output: tmp, info, opts, encoder, enc, mode, seek, length: PREVIEW_LEN });
      try {
        await spawnFfmpeg(built.args).done;
        used = encoder;
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        rm(tmp);
      }
    }
    if (lastErr || !used) throw lastErr || new Error('aucun encodeur disponible');
    const seconds = (Date.now() - started) / 1000;
    const size = fs.statSync(tmp).size;
    await frame(src, seek + 8, path.join(dir, `${id}-a.jpg`));
    await frame(tmp, 8, path.join(dir, `${id}-b.jpg`));
    rm(tmp);
    return {
      estSize: Math.round((size / PREVIEW_LEN) * info.duration),
      srcSize: info.size,
      encoder: ENC_LABEL[used],
      // vitesse mesurée sur l'extrait : durée estimée de la conversion complète
      estSeconds: Math.round((seconds / PREVIEW_LEN) * info.duration),
      at: seek + 8,
      before: `/api/optimize/preview/${id}-a.jpg`,
      after: `/api/optimize/preview/${id}-b.jpg`,
    };
  } finally {
    previewBusy = false;
  }
}

export function previewFile(name) {
  if (!/^[a-f0-9]{12}-[ab]\.jpg$/.test(name)) return null;
  const p = path.join(previewDir(), name);
  return fs.existsSync(p) ? p : null;
}
