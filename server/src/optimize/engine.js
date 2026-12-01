/**
 * Moteur de conversion : ffprobe, détection de l'encodeur (GPU / processeur)
 * et construction de la commande ffmpeg.
 */
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import { config } from '../config.js';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

export const CODECS = { hevc: 'H.265', h264: 'H.264', av1: 'AV1' };
const WIDTHS = { 2160: 3840, 1080: 1920, 720: 1280, 480: 854 };

function run(cmd, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || '');
        return reject(err);
      }
      resolve(String(stdout));
    });
  });
}

// ─── ffprobe ───

const FR = /^(fr|fre|fra|french|français)$/i;
export const isFrench = (lang) => FR.test(lang || '');

export async function probe(file) {
  const out = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60000);
  const j = JSON.parse(out);
  const streams = j.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const hdr = v && /smpte2084|arib-std-b67/.test(v.color_transfer || '') ? (v.color_transfer === 'arib-std-b67' ? 'HLG' : 'HDR10') : null;
  const dovi = v?.side_data_list?.some((d) => /dovi|dolby/i.test(d.side_data_type || ''));
  return {
    duration: Number(j.format?.duration) || Number(v?.duration) || 0,
    size: Number(j.format?.size) || 0,
    bitrate: Number(j.format?.bit_rate) || 0,
    video: v && {
      index: v.index,
      codec: v.codec_name,
      width: v.width,
      height: v.height,
      pixFmt: v.pix_fmt,
      tenBit: /10|12/.test(v.pix_fmt || ''),
      hdr: dovi ? 'Dolby Vision' : hdr,
      colorTransfer: v.color_transfer,
    },
    audio: streams
      .filter((s) => s.codec_type === 'audio')
      .map((s) => ({ index: s.index, codec: s.codec_name, channels: s.channels, lang: s.tags?.language || '', title: s.tags?.title || '', default: !!s.disposition?.default })),
    subs: streams
      .filter((s) => s.codec_type === 'subtitle')
      .map((s) => ({ index: s.index, codec: s.codec_name, lang: s.tags?.language || '', forced: !!s.disposition?.forced })),
    attachments: streams.filter((s) => s.codec_type === 'attachment').length,
  };
}

// ─── Détection de l'encodeur ───

let detected = null;

function renderNodes() {
  try {
    return fs
      .readdirSync('/dev/dri')
      .filter((f) => f.startsWith('renderD'))
      .sort()
      .map((f) => `/dev/dri/${f}`);
  } catch {
    return [];
  }
}

function gpuVendor(node) {
  try {
    const id = fs.readFileSync(`/sys/class/drm/${node.split('/').pop()}/device/vendor`, 'utf8').trim();
    return { '0x8086': 'Intel', '0x1002': 'AMD', '0x10de': 'NVIDIA' }[id] || null;
  } catch {
    return null;
  }
}

const testInput = ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=0.2'];

let lastTryError = '';
async function tryEncode(args) {
  try {
    await run(FFMPEG, [...args, '-frames:v', '3', '-f', 'null', '-'], 20000);
    return true;
  } catch (e) {
    lastTryError = String(e.stderr || e.message || '')
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-2)
      .join(' ')
      .slice(0, 300);
    return false;
  }
}

/** Teste réellement chaque encodeur matériel (un /dev/dri présent ne suffit pas : pilote, droits…) */
export async function detectEncoders(force = false) {
  if (detected && !force) return detected;
  const res = { ffmpeg: null, vaapi: null, nvenc: null, cpu: [], tonemapCpu: false, error: null, gpuNodes: [], gpuError: null };
  try {
    const v = await run(FFMPEG, ['-hide_banner', '-version']);
    res.ffmpeg = v.split('\n')[0].replace(/^ffmpeg version\s*/, '').split(' ')[0];
  } catch {
    res.error = "ffmpeg est introuvable dans le conteneur. Reconstruisez l'image (il y est inclus depuis cette version).";
    return (detected = res);
  }
  const encList = await run(FFMPEG, ['-hide_banner', '-encoders']).catch(() => '');
  const filters = await run(FFMPEG, ['-hide_banner', '-filters']).catch(() => '');
  res.cpu = ['libx265', 'libx264', 'libsvtav1'].filter((e) => encList.includes(` ${e} `));
  res.tonemapCpu = /\szscale\s/.test(filters) && /\stonemap\s/.test(filters);

  // VAAPI (Intel / AMD) : on essaie chaque nœud de rendu (ex. renderD129 dans un LXC)
  const nodes = config.optimize.device ? [config.optimize.device] : renderNodes();
  res.gpuNodes = nodes;
  if (!nodes.length) res.gpuError = 'aucun /dev/dri/renderD* dans le conteneur (ajoutez devices: /dev/dri:/dev/dri)';
  for (const node of nodes) {
    try {
      fs.accessSync(node, fs.constants.R_OK | fs.constants.W_OK);
    } catch {
      res.gpuError = `${node} : accès refusé (ajoutez group_add avec le groupe du périphérique, ou user: "0:0")`;
      continue;
    }
    const codecs = [];
    for (const c of ['hevc', 'h264', 'av1']) {
      if (!encList.includes(`${c}_vaapi`)) continue;
      const ok = await tryEncode(['-vaapi_device', node, ...testInput, '-vf', 'format=nv12,hwupload', '-c:v', `${c}_vaapi`]);
      if (ok) codecs.push(c);
    }
    if (!codecs.length) {
      res.gpuError = `${node}${gpuVendor(node) ? ` (${gpuVendor(node)})` : ''} : encodage VAAPI impossible — ${lastTryError || 'erreur inconnue'}`;
      continue;
    }
    {
      const tenBit = await tryEncode(['-vaapi_device', node, ...testInput, '-vf', 'format=p010,hwupload', '-c:v', 'hevc_vaapi', '-profile:v', 'main10']);
      const tonemap = /tonemap_vaapi/.test(filters);
      res.vaapi = { device: node, vendor: gpuVendor(node), codecs, tenBit, tonemap };
      res.gpuError = null;
      break;
    }
  }
  // NVIDIA
  if (/nvenc/.test(encList) && fs.existsSync('/dev/nvidia0')) {
    const codecs = [];
    for (const c of ['hevc', 'h264', 'av1']) {
      if (encList.includes(`${c}_nvenc`) && (await tryEncode([...testInput, '-c:v', `${c}_nvenc`]))) codecs.push(c);
    }
    if (codecs.length) res.nvenc = { codecs };
  }
  return (detected = res);
}

const CPU_ENC = { hevc: 'libx265', h264: 'libx264', av1: 'libsvtav1' };

/** Encodeur retenu pour un codec selon le réglage (auto = GPU si possible) */
export function pickEncoder(enc, codec) {
  const pref = config.optimize.encoder || 'auto';
  const can = {
    vaapi: enc.vaapi?.codecs.includes(codec),
    nvenc: enc.nvenc?.codecs.includes(codec),
    cpu: enc.cpu.includes(CPU_ENC[codec]),
  };
  if (pref !== 'auto' && can[pref]) return pref;
  if (pref === 'auto') {
    if (can.nvenc) return 'nvenc';
    if (can.vaapi) return 'vaapi';
  }
  if (can.cpu) return 'cpu';
  return can.vaapi ? 'vaapi' : can.nvenc ? 'nvenc' : null;
}

export function encoderLabel(enc) {
  if (!enc) return 'aucun';
  if (enc.nvenc && (config.optimize.encoder === 'nvenc' || config.optimize.encoder === 'auto' || !config.optimize.encoder)) return 'NVIDIA NVENC';
  if (enc.vaapi && config.optimize.encoder !== 'cpu') {
    const v = enc.vaapi.vendor === 'Intel' ? 'Intel Quick Sync' : enc.vaapi.vendor ? `${enc.vaapi.vendor} (VAAPI)` : 'GPU (VAAPI)';
    return `${v} · ${enc.vaapi.device.replace('/dev/dri/', '')}`;
  }
  return 'Processeur';
}

// ─── Débits cibles et estimation ───

/** Classe de résolution d'après la largeur (gère les films en 2.39:1) */
export function resClass(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w >= 3200 || h >= 1700) return 2160;
  if (w >= 1700 || h >= 900) return 1080;
  if (w >= 1100 || h >= 650) return 720;
  return 480;
}

// kb/s pour du H.265 « équilibré »
const BASE = { 2160: 12000, 1080: 4000, 720: 2000, 480: 1000 };
const CODEC_K = { hevc: 1, h264: 1.6, av1: 0.7 };
const QUALITY_K = { compact: 0.7, balanced: 1, high: 1.4 };

export function outHeightClass(srcClass, height) {
  const h = Number(height);
  return h && h < srcClass ? h : srcClass;
}

/** Débit vidéo visé (kb/s), jamais au-dessus de 85 % du débit d'origine */
export function targetVideoKbps(opts, src) {
  const cls = outHeightClass(src.resClass, opts.height);
  let k = BASE[cls] * (CODEC_K[opts.codec] || 1) * (QUALITY_K[opts.quality] || 1);
  if (src.hdr && opts.hdr !== 'sdr') k *= 1.15;
  // proportionnel à la surface réelle (2.39:1 = moins de pixels qu'un 16:9)
  if (src.width && src.height) {
    const ar = src.width / src.height;
    if (ar > 1.85) k *= Math.max(0.75, 1.78 / ar);
  }
  if (src.videoKbps) k = Math.min(k, src.videoKbps * 0.85);
  return Math.round(k);
}

const AAC_KBPS = (ch) => (ch >= 6 ? 384 : 192);

export function audioKbps(opts, src) {
  const n = src.audioStreams || 1;
  const kept = opts.audio === 'copy' ? n : Math.min(n, 2);
  if (opts.audio === 'aac') return kept * AAC_KBPS(src.audioChannels || 6);
  return kept * (src.audioKbps || 640);
}

/** Taille estimée (octets) après conversion */
export function estimate(opts, src) {
  if (!src.duration) return null;
  const kbps = targetVideoKbps(opts, src) + audioKbps(opts, src) + 30; // + sous-titres / conteneur
  return Math.round((kbps * 1000 * src.duration) / 8);
}

// ─── Commande ffmpeg ───

function pickAudio(info, mode) {
  if (mode === 'copy' || !info.audio.length) return info.audio;
  const fr = info.audio.filter((a) => isFrench(a.lang));
  const others = info.audio.filter((a) => !isFrench(a.lang));
  // VO = première piste non française (souvent la piste d'origine)
  const vo = others[0];
  const kept = [...fr.slice(0, 2), ...(vo ? [vo] : [])];
  if (!kept.length) return info.audio.slice(0, 2);
  return info.audio.filter((a) => kept.includes(a));
}

function pickSubs(info, mode) {
  if (mode === 'none') return [];
  if (mode === 'fr') return info.subs.filter((s) => isFrench(s.lang));
  return info.subs;
}

const evenH = (srcW, srcH, w) => Math.max(2, Math.round((srcH * w) / srcW / 2) * 2);

/**
 * Construit les arguments ffmpeg.
 * mode : 'hw' (décodage + encodage GPU), 'upload' (décodage processeur, encodage GPU), 'cpu'
 */
export function buildArgs({ input, output, info, opts, encoder, enc, mode = 'hw', seek, length }) {
  const v = info.video;
  const srcClass = resClass(v.width, v.height);
  const outClass = outHeightClass(srcClass, opts.height);
  const scaleW = outClass < srcClass ? Math.min(WIDTHS[outClass], v.width) : null;
  const scaleH = scaleW ? evenH(v.width, v.height, scaleW) : null;
  const hdrIn = !!v.hdr;
  // H.264 en HDR est mal lu par les lecteurs : on passe alors en SDR
  const toSdr = hdrIn && (opts.hdr === 'sdr' || opts.codec === 'h264');
  const keepHdr = hdrIn && !toSdr;
  // une source 10 bits sans HDR peut passer en 8 bits si le GPU ne sait pas encoder en 10 bits (ex. Intel Skylake)
  const gpu8only = encoder === 'vaapi' && enc?.vaapi && !enc.vaapi.tenBit;
  const tenBit = keepHdr || (v.tenBit && opts.codec !== 'h264' && !gpu8only);
  const kbps = targetVideoKbps(opts, {
    resClass: srcClass,
    width: v.width,
    height: v.height,
    hdr: hdrIn,
    videoKbps: info.videoKbps,
  });

  const args = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-progress', 'pipe:1', '-nostats'];
  const useHw = encoder === 'vaapi';
  if (useHw) {
    args.push('-init_hw_device', `vaapi=va:${enc.vaapi.device}`, '-filter_hw_device', 'va');
    if (mode === 'hw') args.push('-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi');
  }
  if (seek != null) args.push('-ss', String(seek));
  args.push('-i', input);
  if (length != null) args.push('-t', String(length));

  // Filtres vidéo
  const vf = [];
  if (useHw) {
    if (mode !== 'hw') vf.push(`format=${tenBit || (v.tenBit && !gpu8only) ? 'p010' : 'nv12'}`, 'hwupload');
    if (toSdr) vf.push('tonemap_vaapi=format=nv12:t=bt709:m=bt709:p=bt709');
    const fmt = tenBit ? 'p010' : 'nv12';
    vf.push(scaleW ? `scale_vaapi=w=${scaleW}:h=${scaleH}:format=${fmt}` : `scale_vaapi=format=${fmt}`);
  } else {
    if (scaleW) vf.push(`scale=${scaleW}:${scaleH}:flags=lanczos`);
    if (toSdr) vf.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
    vf.push(`format=${tenBit ? (encoder === 'nvenc' ? 'p010le' : 'yuv420p10le') : 'yuv420p'}`);
  }

  args.push('-map', `0:${v.index}`);
  if (vf.length) args.push('-filter:v:0', vf.join(','));

  const vName = { vaapi: `${opts.codec}_vaapi`, nvenc: `${opts.codec}_nvenc`, cpu: CPU_ENC[opts.codec] }[encoder];
  args.push('-c:v:0', vName);
  const rate = ['-b:v:0', `${kbps}k`, '-maxrate:v:0', `${Math.round(kbps * 1.5)}k`, '-bufsize:v:0', `${kbps * 2}k`];
  if (encoder === 'vaapi') {
    args.push('-rc_mode', 'VBR', ...rate);
    if (tenBit && opts.codec === 'hevc') args.push('-profile:v:0', 'main10');
  } else if (encoder === 'nvenc') {
    args.push('-preset', 'p5', '-rc', 'vbr', ...rate);
    if (tenBit && opts.codec === 'hevc') args.push('-profile:v:0', 'main10');
  } else if (opts.codec === 'hevc') {
    const hdrParams = tenBit && hdrIn ? ':hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc' : '';
    args.push('-preset', 'medium', ...rate, '-x265-params', `log-level=error${hdrParams}`);
  } else if (opts.codec === 'h264') {
    args.push('-preset', 'medium', ...rate);
  } else {
    args.push('-preset', '8', '-b:v:0', `${kbps}k`);
  }
  if (tenBit && hdrIn) args.push('-color_primaries', 'bt2020', '-color_trc', v.colorTransfer || 'smpte2084', '-colorspace', 'bt2020nc');
  if (toSdr) args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  if (opts.codec === 'hevc') args.push('-tag:v:0', 'hvc1');

  // Audio
  const audio = pickAudio(info, opts.audio);
  audio.forEach((a, i) => {
    args.push('-map', `0:${a.index}`);
    if (opts.audio === 'aac') {
      const ch = Math.min(a.channels || 2, 6);
      args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, `${AAC_KBPS(ch)}k`, `-ac:a:${i}`, String(ch));
    } else args.push(`-c:a:${i}`, 'copy');
  });
  // Sous-titres (mov_text des .mp4 n'existe pas en .mkv : converti en SRT)
  const subs = pickSubs(info, opts.subs);
  subs.forEach((s, i) => {
    args.push('-map', `0:${s.index}`, `-c:s:${i}`, s.codec === 'mov_text' ? 'srt' : 'copy');
  });
  if (info.attachments && seek == null) args.push('-map', '0:t?', '-c:t', 'copy');
  args.push('-map_metadata', '0', '-map_chapters', seek == null ? '0' : '-1', '-max_muxing_queue_size', '4096', '-f', 'matroska', output);
  return { args, expected: { audio: audio.length, subs: subs.length }, kbps, toSdr, scaleW, scaleH };
}

/** Lance ffmpeg ; onProgress reçoit { seconds, fps, speed, size } */
export function spawnFfmpeg(args, onProgress) {
  const child = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  let cur = {};
  let stderr = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const [k, val] = line.split('=');
      if (k === 'out_time_us' || k === 'out_time_ms') cur.seconds = Number(val) / 1e6;
      else if (k === 'fps') cur.fps = Number(val);
      else if (k === 'speed') cur.speed = parseFloat(val);
      else if (k === 'total_size') cur.size = Number(val);
      else if (k === 'progress') {
        if (Number.isFinite(cur.seconds)) onProgress?.({ ...cur });
        cur = {};
      }
    }
  });
  child.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-4000);
  });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else {
        const e = new Error(signal ? `ffmpeg arrêté (${signal})` : `ffmpeg a échoué (code ${code}) : ${stderr.trim().split('\n').slice(-3).join(' ')}`);
        e.signal = signal;
        reject(e);
      }
    });
  });
  return { child, done };
}

/** Image JPEG à un instant donné (aperçu avant / après) */
export function frame(input, at, output) {
  return run(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '4', output], 60000);
}
