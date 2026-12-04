<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, notify, optimizePreset } from '../api.js';
import LibraryModal from './LibraryModal.vue';
import { formatBytes, duration, relDate } from '../util.js';
import {
  RefreshCw, TriangleAlert, Play, Pause, X, Undo2, ChevronRight, ChevronDown, Eye, SlidersHorizontal, Cpu, HardDrive, Clock, Trash2, RotateCcw, Settings as SettingsIcon,
} from 'lucide-vue-next';

const emit = defineEmits(['settings']);

// ─── Estimation (même calcul que le serveur) ───
const BASE = { 2160: 12000, 1080: 4000, 720: 2000, 480: 1000 };
const CODEC_K = { hevc: 1, h264: 1.6, av1: 0.7 };
const QUALITY_K = { compact: 0.7, balanced: 1, high: 1.4 };
const DEFAULT = { codec: 'hevc', height: 0, quality: 'balanced', hdr: 'keep', audio: 'copy', subs: 'all' };

function estimate(o, it) {
  if (!it.duration) return null;
  const cls = o.height && o.height < it.resClass ? o.height : it.resClass;
  let k = BASE[cls] * CODEC_K[o.codec] * QUALITY_K[o.quality];
  if (it.hdr && o.hdr !== 'sdr' && o.codec !== 'h264') k *= 1.15;
  if (it.width && it.height && it.width / it.height > 1.85) k *= Math.max(0.75, 1.78 / (it.width / it.height));
  if (it.videoKbps) k = Math.min(k, it.videoKbps * 0.85);
  const n = it.audioStreams || 1;
  const kept = o.audio === 'copy' ? n : Math.min(n, 2);
  const a = o.audio === 'aac' ? kept * ((it.audioChannels || 6) >= 6 ? 384 : 192) : kept * (it.audioKbps || 640);
  return Math.round(((k + a + 30) * 1000 * it.duration) / 8);
}

const PRESETS = [
  { key: 'none', label: 'Ne rien faire' },
  { key: 'hevc', label: 'H.265 · même résolution', opts: { codec: 'hevc' } },
  { key: 'hevc-1080', label: 'H.265 · 1080p', opts: { codec: 'hevc', height: 1080 } },
  { key: 'hevc-720', label: 'H.265 · 720p', opts: { codec: 'hevc', height: 720 } },
  { key: 'av1', label: 'AV1 · même résolution', opts: { codec: 'av1' } },
  { key: 'h264-1080', label: 'H.264 · 1080p (lecture partout)', opts: { codec: 'h264', height: 1080 } },
  { key: 'custom', label: 'Personnalisé…' },
];
const presetOpts = (key) => ({ ...DEFAULT, ...(PRESETS.find((p) => p.key === key)?.opts || {}) });

const CODEC_LABEL = { hevc: 'H.265', h264: 'H.264', av1: 'AV1' };
function optsLabel(o) {
  if (!o) return 'Ne rien faire';
  const parts = [o.height ? `${o.height}p` : 'même résolution', CODEC_LABEL[o.codec]];
  if (o.quality !== 'balanced') parts.push(o.quality === 'compact' ? 'compacte' : 'haute qualité');
  if (o.hdr === 'sdr') parts.push('SDR');
  if (o.audio === 'frvo') parts.push('audio VF + VO');
  if (o.audio === 'aac') parts.push('audio AAC');
  if (o.subs === 'fr') parts.push('sous-titres FR');
  if (o.subs === 'none') parts.push('sans sous-titres');
  return parts.join(' · ');
}

/** Choix proposé par défaut : on ne touche pas à ce qui est déjà bien compressé */
function suggest(it) {
  const modern = it.codec === 'HEVC' || it.codec === 'AV1';
  let key = modern ? (it.resClass === 2160 && it.size > 30 * 1024 ** 3 ? 'hevc' : 'none') : 'hevc';
  if (key !== 'none') {
    const e = estimate(presetOpts(key), it);
    if (!e || e > it.size * 0.75) key = 'none';
  }
  return key;
}

// ─── État ───
function lsGet(k, d) {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
}
function lsSet(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* navigation privée */
  }
}

const minGb = ref(Number(lsGet('mm-opt-min', 8)) || 8);
const scan = ref(null);
const scanning = ref(false);
const scanError = ref('');
const st = ref(null);
const kind = ref('all');
const codecFilter = ref('all');
const hideDone = ref(true);
const query = ref('');
const choices = reactive({}); // clé fichier → { preset, opts }
const selected = reactive(new Set());
const open = reactive(new Set()); // séries dépliées
const bulkPreset = ref('hevc');
const busy = ref(false);

// ─── Fiche du film / de la série (clic sur l'affiche) ───
const fiche = ref(null); // { type, id, season, episode }
function openFiche(it, withEpisode = false) {
  let season = null;
  let episode = null;
  if (withEpisode && it.type === 'tv') {
    season = it.season ?? null;
    episode = it.episode ?? null;
    const m = /^S(\d+)E(\d+)/.exec(it.label || ''); // anciennes conversions sans numéro d'épisode
    if (m && (season == null || episode == null)) [season, episode] = [Number(m[1]), Number(m[2])];
  }
  fiche.value = { type: it.type, id: it.arrId, season, episode };
}

// Alerte « fichier volumineux » : fichiers présélectionnés
function applyPreset() {
  const keys = optimizePreset.keys;
  if (!keys.length) return;
  const found = scan.value.items.filter((i) => keys.includes(i.key));
  if (found.length < keys.length && minGb.value > 1) {
    minGb.value = 1; // fichier sous le seuil d'analyse : on élargit (nouvelle analyse via le watch)
    return;
  }
  optimizePreset.keys = [];
  for (const it of found) {
    selected.add(it.key);
    if (it.type === 'tv') open.add(`s:${it.arrId}`);
  }
}

async function loadScan(refresh = false) {
  scanning.value = true;
  scanError.value = '';
  try {
    scan.value = await api.optimizeScan(minGb.value, refresh);
    applyPreset();
    for (const it of scan.value.items) {
      if (!choices[it.key]) {
        const p = suggest(it);
        choices[it.key] = { preset: p, opts: p === 'none' ? null : presetOpts(p) };
      }
    }
  } catch (e) {
    scanError.value = e.message;
  } finally {
    scanning.value = false;
  }
}

let pollTimer = null;
async function loadStatus() {
  try {
    st.value = await api.optimizeStatus();
  } catch (e) {
    scanError.value ||= e.message;
  }
  clearTimeout(pollTimer);
  const active = st.value?.jobs?.some((j) => j.status === 'running' || j.status === 'paused' || (j.status === 'queued' && j.forced));
  pollTimer = setTimeout(loadStatus, active ? 3000 : 20000);
}

onMounted(() => {
  loadScan();
  loadStatus();
});
onUnmounted(() => clearTimeout(pollTimer));

let debounce = null;
watch(minGb, (v) => {
  lsSet('mm-opt-min', v);
  clearTimeout(debounce);
  debounce = setTimeout(() => loadScan(), 500);
});

// ─── Fichiers déjà traités / en file ───
const jobsByKey = computed(() => {
  const m = new Map();
  for (const j of st.value?.jobs || []) if (!m.has(j.key)) m.set(j.key, j);
  return m;
});
const optimizedPaths = computed(() => new Set((st.value?.jobs || []).filter((j) => j.status === 'done').map((j) => j.outArrPath)));
function fileState(it) {
  if (optimizedPaths.value.has(it.path)) return 'done';
  const j = jobsByKey.value.get(it.key);
  if (j && ['queued', 'running', 'paused'].includes(j.status)) return 'queued';
  return null;
}

// ─── Liste filtrée et groupée ───
const items = computed(() => {
  let list = scan.value?.items || [];
  if (kind.value !== 'all') list = list.filter((i) => i.type === kind.value);
  if (codecFilter.value === 'old') list = list.filter((i) => i.codec !== 'HEVC' && i.codec !== 'AV1');
  else if (codecFilter.value !== 'all') list = list.filter((i) => i.codec === codecFilter.value);
  if (hideDone.value) list = list.filter((i) => !fileState(i));
  if (query.value) {
    const q = query.value.toLowerCase();
    list = list.filter((i) => i.title.toLowerCase().includes(q));
  }
  return list;
});

const groups = computed(() => {
  const out = [];
  const series = new Map();
  for (const it of items.value) {
    if (it.type === 'movie') {
      out.push({ key: it.key, kind: 'movie', items: [it], title: it.title, size: it.size, first: it });
      continue;
    }
    const k = `s:${it.arrId}`;
    if (!series.has(k)) {
      const g = { key: k, kind: 'tv', items: [], title: it.title, size: 0, first: it };
      series.set(k, g);
      out.push(g);
    }
    const g = series.get(k);
    g.items.push(it);
    g.size += it.size;
  }
  for (const g of series.values()) g.items.sort((a, b) => a.label.localeCompare(b.label));
  return out.sort((a, b) => b.size - a.size);
});

const totals = computed(() => {
  const list = items.value;
  return { n: list.length, size: list.reduce((s, i) => s + i.size, 0) };
});

const estOf = (it) => {
  const c = choices[it.key];
  return c?.opts ? estimate(c.opts, it) : null;
};
function groupEst(g) {
  let after = 0;
  let any = false;
  for (const it of g.items) {
    const e = estOf(it);
    if (e) any = true;
    after += e ?? it.size;
  }
  return any ? after : null;
}
function groupPreset(g) {
  const set = new Set(g.items.map((i) => choices[i.key]?.preset));
  return set.size === 1 ? [...set][0] : 'mixed';
}
function setChoice(keys, preset, opts) {
  for (const k of keys) choices[k] = { preset, opts: preset === 'none' ? null : { ...(opts || presetOpts(preset)) } };
}
function onPreset(g, value, it = null) {
  const targets = it ? [it] : g.items;
  if (value === 'custom') return openCustom(targets);
  if (value === 'mixed') return;
  setChoice(targets.map((i) => i.key), value);
}

// ─── Sélection ───
const isSel = (g) => g.items.every((i) => selected.has(i.key));
const someSel = (g) => !isSel(g) && g.items.some((i) => selected.has(i.key));
function toggleGroup(g) {
  const on = !isSel(g);
  for (const i of g.items) on ? selected.add(i.key) : selected.delete(i.key);
}
function toggleItem(it) {
  selected.has(it.key) ? selected.delete(it.key) : selected.add(it.key);
}
const allSel = computed(() => items.value.length > 0 && items.value.every((i) => selected.has(i.key)));
function toggleAll() {
  const on = !allSel.value;
  for (const i of items.value) on ? selected.add(i.key) : selected.delete(i.key);
}
const selItems = computed(() => (scan.value?.items || []).filter((i) => selected.has(i.key)));
const selToConvert = computed(() => selItems.value.filter((i) => choices[i.key]?.opts && !fileState(i)));
const selGain = computed(() => selToConvert.value.reduce((s, i) => s + Math.max(0, i.size - (estOf(i) ?? i.size)), 0));
const allGain = computed(() => items.value.reduce((s, i) => s + Math.max(0, i.size - (estOf(i) ?? i.size)), 0));

function applyBulk() {
  if (bulkPreset.value === 'custom') return openCustom(selItems.value);
  setChoice(selItems.value.map((i) => i.key), bulkPreset.value);
}

async function enqueue(now = false) {
  const list = selToConvert.value;
  if (!list.length) return notify('Choisissez une conversion pour les fichiers sélectionnés');
  busy.value = true;
  try {
    const r = await api.optimizeQueue(list.map((i) => ({ key: i.key, opts: choices[i.key].opts })), now);
    selected.clear();
    notify(now ? `${r.added} conversion(s) lancée(s)` : `${r.added} conversion(s) ajoutée(s) à la file`);
    await loadStatus();
  } catch (e) {
    notify(e.message);
  } finally {
    busy.value = false;
  }
}

// ─── Conversion personnalisée ───
const custom = ref(null); // { targets, opts }
useBackClose(() => (custom.value = null), () => custom.value);
function openCustom(targets) {
  if (!targets.length) return;
  const first = choices[targets[0].key]?.opts || presetOpts('hevc');
  custom.value = { targets, opts: { ...first } };
}
const customEst = computed(() => {
  if (!custom.value) return null;
  const t = custom.value.targets;
  return { before: t.reduce((s, i) => s + i.size, 0), after: t.reduce((s, i) => s + (estimate(custom.value.opts, i) ?? i.size), 0) };
});
const customHasHdr = computed(() => custom.value?.targets.some((i) => i.hdr));
const customMaxRes = computed(() => Math.max(...(custom.value?.targets.map((i) => i.resClass) || [0])));
function saveCustom() {
  setChoice(custom.value.targets.map((i) => i.key), 'custom', custom.value.opts);
  custom.value = null;
}
const OPTS_UI = [
  { k: 'height', label: 'Résolution', vals: [[0, 'Garder'], [2160, '2160p'], [1080, '1080p'], [720, '720p']] },
  { k: 'codec', label: 'Codec vidéo', vals: [['h264', 'H.264'], ['hevc', 'H.265'], ['av1', 'AV1']] },
  { k: 'quality', label: 'Qualité', vals: [['compact', 'Compacte'], ['balanced', 'Équilibrée'], ['high', 'Haute']] },
  { k: 'hdr', label: 'HDR', vals: [['keep', 'Garder'], ['sdr', 'Convertir en SDR']] },
  { k: 'audio', label: 'Audio', vals: [['copy', 'Tout garder'], ['frvo', 'VF + VO'], ['aac', 'AAC 5.1']] },
  { k: 'subs', label: 'Sous-titres', vals: [['all', 'Tout garder'], ['fr', 'FR seulement'], ['none', 'Aucun']] },
];

// ─── Aperçu ───
const pv = ref(null); // { item, loading, error, result, split }
useBackClose(() => (pv.value = null), () => pv.value);
async function preview(it) {
  const opts = choices[it.key]?.opts;
  if (!opts) return notify("Choisissez d'abord une conversion");
  pv.value = { item: it, opts, loading: true, split: 50 };
  try {
    const result = await api.optimizePreview(it.key, opts);
    if (pv.value?.item === it) pv.value = { ...pv.value, loading: false, result };
  } catch (e) {
    if (pv.value?.item === it) pv.value = { ...pv.value, loading: false, error: e.message };
  }
}

// ─── File d'attente ───
const jobs = computed(() => st.value?.jobs || []);
const activeJobs = computed(() => jobs.value.filter((j) => ['queued', 'running', 'paused'].includes(j.status)));
const pastJobs = computed(() => jobs.value.filter((j) => !['queued', 'running', 'paused'].includes(j.status)).slice(0, 30));
const savedTotal = computed(() => jobs.value.filter((j) => j.status === 'done').reduce((s, j) => s + Math.max(0, (j.srcSize || 0) - (j.outSize || 0)), 0));

async function act(j, action) {
  try {
    await api.optimizeJob(j.id, action);
    if (action === 'revert') notify(`${j.title} : original remis en place`);
    await loadStatus();
    if (action === 'revert') loadScan(true);
  } catch (e) {
    notify(e.message);
  }
}
async function clearHistory() {
  await api.optimizeClear().catch((e) => notify(e.message));
  loadStatus();
}

const win = computed(() => st.value?.window);
const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const pctGain = (a, b) => (a && b ? Math.round((100 * (a - b)) / a) : 0);
function jobLine(j) {
  const p = j.progress || {};
  switch (j.status) {
    case 'queued':
      if (j.forced) return 'Démarre dans un instant…';
      if (!st.value?.enabled) return 'En attente · programmation désactivée (utilisez « Lancer »)';
      return win.value?.open ? 'En attente' : `En attente · démarrera ${win.value?.nextStart ? `à ${hour(win.value.nextStart)}` : 'dans la plage horaire'}`;
    case 'running':
      if (p.step) return p.step;
      return `${p.pct ?? 0} %${p.fps ? ` · ${p.fps} i/s` : ''}${p.eta != null ? ` · reste ${duration(p.eta)}` : ''}${j.encoder ? ` · ${j.encoder}` : ''}`;
    case 'paused':
      return {
        manual: 'En pause',
        watching: "En pause : quelqu'un regarde Jellyfin",
        window: `En pause : hors plage horaire${win.value?.nextStart ? `, reprise à ${hour(win.value.nextStart)}` : ''}`,
        disabled: 'En pause : programmation désactivée',
      }[j.pauseReason] || 'En pause';
    case 'done':
      return `Terminé ${relDate(j.finishedAt)} · ${formatBytes(j.srcSize)} → ${formatBytes(j.outSize)} (−${pctGain(j.srcSize, j.outSize)} %)`;
    case 'skipped':
      return j.note || 'Ignoré';
    case 'failed':
      return `Échec : ${j.error}`;
    case 'cancelled':
      return 'Annulée';
    case 'reverted':
      return 'Annulée : original remis en place';
    default:
      return j.status;
  }
}
function backupLine(j) {
  if (j.status !== 'done') return '';
  if (j.backupGone) return 'original supprimé';
  const until = new Date(Date.parse(j.finishedAt) + (st.value?.keepDays ?? 7) * 86400e3);
  return `original gardé jusqu'au ${until.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
}

const encoderText = computed(() => {
  const e = st.value?.encoders;
  if (!e) return '…';
  if (e.error) return 'ffmpeg absent';
  const pref = st.value.encoder;
  if (e.nvenc && (pref === 'auto' || pref === 'nvenc')) return 'NVIDIA NVENC';
  if (e.vaapi && pref !== 'cpu' && pref !== 'nvenc') return `${e.vaapi.vendor === 'Intel' ? 'Intel Quick Sync' : e.vaapi.vendor ? `${e.vaapi.vendor} (VAAPI)` : 'GPU (VAAPI)'}`;
  return 'Processeur';
});
const encoderSub = computed(() => {
  const e = st.value?.encoders;
  if (!e) return '';
  if (e.error) return e.error;
  if (e.vaapi && encoderText.value !== 'Processeur' && encoderText.value !== 'NVIDIA NVENC') return `${e.vaapi.device} · ${e.vaapi.codecs.map((c) => CODEC_LABEL[c]).join(', ')}`;
  return e.vaapi || e.nvenc ? 'GPU détecté mais non utilisé (Réglages)' : e.gpuError ? `GPU non utilisable : ${e.gpuError}` : 'aucun GPU détecté · conversion plus lente';
});

const tags = (it) => {
  const t = [{ l: `${it.resClass}p`, c: it.resClass === 2160 ? 'hd' : '' }, { l: it.codec }];
  if (it.hdr) t.push({ l: it.hdr, c: 'r' });
  if (it.videoKbps) t.push({ l: `${(it.videoKbps / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mb/s` });
  if (it.audioCodec) t.push({ l: it.audioCodec });
  return t;
};
</script>

<template>
  <section class="opt">
    <!-- Barre d'état de la programmation -->
    <div v-if="st" class="sched" :class="{ off: !st.enabled }">
      <Clock />
      <span v-if="st.enabled">
        Conversions programmées <b>{{ win.label }}</b>
        <template v-if="win.open && !win.anytime"> · plage ouverte</template>
        <template v-else-if="win.nextStart"> · prochaine à {{ hour(win.nextStart) }}</template>
        <template v-if="st.watching?.watching"> · en pause : {{ st.watching.who.join(', ') }}</template>
      </span>
      <span v-else>Programmation désactivée : les conversions en file attendent, sauf si vous cliquez « Lancer ».</span>
      <button class="ghost" @click="emit('settings')"><SettingsIcon /> Réglages</button>
    </div>

    <div class="bar2">
      <label class="thr">
        <b>Fichiers de plus de</b>
        <input v-model.number="minGb" type="range" min="1" max="60" step="1" />
        <span class="val">{{ minGb }} Go</span>
      </label>
      <select v-model="kind">
        <option value="all">Films et épisodes</option>
        <option value="movie">Films</option>
        <option value="tv">Épisodes</option>
      </select>
      <select v-model="codecFilter">
        <option value="all">Codec : tous</option>
        <option value="old">Codec : anciens (H.264, VC-1…)</option>
        <option value="H.264">H.264</option>
        <option value="HEVC">H.265 / HEVC</option>
        <option value="AV1">AV1</option>
      </select>
      <label class="chk"><input v-model="hideDone" type="checkbox" /> Masquer les fichiers déjà traités</label>
      <input v-model="query" type="search" placeholder="Filtrer par titre…" class="q" />
      <span class="sp"></span>
      <button :disabled="scanning" @click="loadScan(true)"><RefreshCw :class="{ spin: scanning }" /> Analyser</button>
    </div>

    <p v-if="scanError" class="error"><TriangleAlert /> {{ scanError }}</p>
    <p v-for="e in scan?.errors || []" :key="e" class="error"><TriangleAlert /> {{ e }}</p>

    <div class="sum">
      <div class="kpi"><b>{{ totals.n }} fichier{{ totals.n > 1 ? 's' : '' }}</b><span>au-dessus de {{ minGb }} Go · {{ formatBytes(totals.size) }} au total</span></div>
      <div class="kpi g"><b>≈ {{ formatBytes(allGain) }}</b><span>récupérables avec les choix ci-dessous</span></div>
      <div class="kpi"><b><Cpu class="ki" />{{ encoderText }}</b><span>{{ encoderSub }}</span></div>
      <div class="kpi"><b><HardDrive class="ki" />{{ st?.disk ? formatBytes(st.disk.free) : '—' }}</b><span>{{ st?.disk ? `libres sur ${st.disk.path}` : 'espace libre inconnu' }}<template v-if="savedTotal"> · {{ formatBytes(savedTotal) }} déjà gagnés</template></span></div>
    </div>

    <div v-if="scanning && !scan" class="spinner"></div>
    <p v-else-if="scan && !groups.length" class="muted empty">Aucun fichier au-dessus de {{ minGb }} Go avec ces filtres.</p>

    <div v-if="groups.length" class="list" :class="{ dim: scanning }">
      <div class="lh">
        <input type="checkbox" :checked="allSel" @change="toggleAll" />
        <span class="c-title">Titre</span><span class="c-size">Taille</span><span class="c-cur">Actuel</span><span class="c-choice">Conversion choisie</span><span class="c-after">Après</span><span class="c-act"></span>
      </div>
      <template v-for="g in groups" :key="g.key">
        <div class="row" :class="{ sel: isSel(g) }">
          <input type="checkbox" :checked="isSel(g)" :indeterminate.prop="someSel(g)" @change="toggleGroup(g)" />
          <div class="c-title">
            <img :src="g.first.poster" alt="" loading="lazy" class="link" :title="`Voir la fiche de ${g.title}`" @click="openFiche(g.first)" @error="(e) => (e.target.style.visibility = 'hidden')" />
            <div class="tt">
              <button v-if="g.kind === 'tv'" class="ghost exp" @click="open.has(g.key) ? open.delete(g.key) : open.add(g.key)">
                <ChevronDown v-if="open.has(g.key)" /><ChevronRight v-else /><b>{{ g.title }}</b>
              </button>
              <b v-else>{{ g.title }}</b>
              <span class="muted small">
                <template v-if="g.kind === 'movie'">{{ g.first.year }} · Film<template v-if="fileState(g.first) === 'done'"> · <span class="okc">déjà optimisé</span></template><template v-else-if="fileState(g.first) === 'queued'"> · <span class="acc">en file</span></template></template>
                <template v-else>Série · {{ g.items.length }} fichier{{ g.items.length > 1 ? 's' : '' }}</template>
              </span>
            </div>
          </div>
          <div class="c-size"><b>{{ formatBytes(g.size) }}</b><span v-if="g.items.length > 1" class="muted small per"> ~{{ formatBytes(g.size / g.items.length) }} / fichier</span></div>
          <div class="c-cur"><span v-for="t in tags(g.first)" :key="t.l" class="tag" :class="t.c">{{ t.l }}</span></div>
          <div class="c-choice">
            <select :value="groupPreset(g)" @change="(e) => onPreset(g, e.target.value)">
              <option v-if="groupPreset(g) === 'mixed'" value="mixed">Choix différents selon l'épisode</option>
              <option v-for="p in PRESETS" :key="p.key" :value="p.key">{{ p.key === 'custom' && groupPreset(g) === 'custom' ? optsLabel(choices[g.first.key].opts) : p.label }}</option>
            </select>
            <button v-if="groupPreset(g) !== 'none'" class="ghost icon-only" title="Personnaliser" @click="openCustom(g.items)"><SlidersHorizontal /></button>
          </div>
          <div class="c-after">
            <template v-if="groupEst(g)"><b class="gain">≈ {{ formatBytes(groupEst(g)) }}</b> <span class="gain small">(−{{ pctGain(g.size, groupEst(g)) }} %)</span></template>
            <span v-else class="muted">—</span>
          </div>
          <div class="c-act">
            <button v-if="g.kind === 'movie' && choices[g.first.key]?.opts" class="ghost" title="Encoder 20 secondes pour juger la qualité et la taille" @click="preview(g.first)"><Eye /> Aperçu</button>
          </div>
        </div>
        <template v-if="g.kind === 'tv' && open.has(g.key)">
          <div v-for="it in g.items" :key="it.key" class="row sub" :class="{ sel: selected.has(it.key) }">
            <input type="checkbox" :checked="selected.has(it.key)" @change="toggleItem(it)" />
            <div class="c-title">
              <img :src="it.poster" alt="" loading="lazy" class="link ep-poster" :title="`Voir ${it.label} dans la fiche de ${it.title}`" @click="openFiche(it, true)" @error="(e) => (e.target.style.visibility = 'hidden')" />
              <div class="tt">
                <b class="link" tabindex="0" :title="`Voir ${it.label} dans la fiche de ${it.title}`" @click="openFiche(it, true)">{{ it.label }}</b>
                <span class="muted small">{{ it.episodeTitle }}<template v-if="fileState(it) === 'done'"> · <span class="okc">déjà optimisé</span></template><template v-else-if="fileState(it) === 'queued'"> · <span class="acc">en file</span></template></span>
              </div>
            </div>
            <div class="c-size">{{ formatBytes(it.size) }}</div>
            <div class="c-cur"><span v-for="t in tags(it)" :key="t.l" class="tag" :class="t.c">{{ t.l }}</span></div>
            <div class="c-choice">
              <select :value="choices[it.key]?.preset" @change="(e) => onPreset(g, e.target.value, it)">
                <option v-for="p in PRESETS" :key="p.key" :value="p.key">{{ p.key === 'custom' && choices[it.key]?.preset === 'custom' ? optsLabel(choices[it.key].opts) : p.label }}</option>
              </select>
            </div>
            <div class="c-after">
              <template v-if="estOf(it)"><span class="gain">≈ {{ formatBytes(estOf(it)) }}</span></template><span v-else class="muted">—</span>
            </div>
            <div class="c-act">
              <button v-if="choices[it.key]?.opts" class="ghost" @click="preview(it)"><Eye /> Aperçu</button>
            </div>
          </div>
        </template>
      </template>
    </div>

    <!-- Actions sur la sélection -->
    <div v-if="selected.size" class="bulk">
      <span><b>{{ selected.size }}</b> sélectionné{{ selected.size > 1 ? 's' : '' }}<template v-if="selGain"> · gain ≈ <b class="gain">{{ formatBytes(selGain) }}</b></template></span>
      <span class="apply">
        <select v-model="bulkPreset"><option v-for="p in PRESETS" :key="p.key" :value="p.key">{{ p.label }}</option></select>
        <button @click="applyBulk">Appliquer</button>
      </span>
      <span class="sp"></span>
      <button class="ghost" @click="selected.clear()">Désélectionner</button>
      <button class="now" :disabled="busy || !selToConvert.length" title="Démarre tout de suite, sans attendre la plage horaire" @click="enqueue(true)"><Play /> <span>Convertir maintenant</span></button>
      <button class="primary" :disabled="busy || !selToConvert.length" @click="enqueue(false)"><Clock /> Programmer {{ selToConvert.length }} conversion{{ selToConvert.length > 1 ? 's' : '' }}</button>
    </div>

    <!-- File d'attente -->
    <h2 class="ttl">File d'attente <span v-if="activeJobs.length" class="muted">· {{ activeJobs.length }}</span></h2>
    <p v-if="!activeJobs.length" class="muted small">Aucune conversion en attente. Sélectionnez des fichiers ci-dessus puis « Programmer ».</p>
    <div v-for="j in activeJobs" :key="j.id" class="job" :class="j.status">
      <img :src="j.poster" alt="" loading="lazy" class="link" :title="`Voir la fiche de ${j.title}`" @click="openFiche(j, true)" @error="(e) => (e.target.style.visibility = 'hidden')" />
      <div class="jb">
        <b>{{ j.title }}</b> <span class="muted small">{{ j.label }} · {{ optsLabel(j.opts) }} · {{ formatBytes(j.srcSize) }} → ~{{ formatBytes(j.estSize) }}</span>
        <div v-if="j.status !== 'queued'" class="progress"><i :style="{ width: `${j.progress?.pct || 0}%`, background: j.status === 'paused' ? '#6b7080' : 'var(--accent)' }"></i></div>
        <div class="muted small">{{ jobLine(j) }}</div>
      </div>
      <div class="ja">
        <button v-if="j.status === 'queued' && !j.forced" title="Lancer maintenant, sans attendre la plage horaire" @click="act(j, 'start')"><Play /> Lancer</button>
        <button v-if="j.status === 'running'" class="icon-only" title="Mettre en pause" @click="act(j, 'pause')"><Pause /></button>
        <button v-if="j.status === 'paused'" class="icon-only" title="Reprendre" @click="act(j, 'resume')"><Play /></button>
        <button class="icon-only btn-danger" title="Annuler" @click="act(j, 'cancel')"><X /></button>
      </div>
    </div>

    <template v-if="pastJobs.length">
      <h2 class="ttl">Historique <button class="ghost small" title="Retirer les conversions terminées (les originaux encore gardés restent récupérables)" @click="clearHistory"><Trash2 /> Nettoyer</button></h2>
      <div v-for="j in pastJobs" :key="j.id" class="job past" :class="j.status">
        <img :src="j.poster" alt="" loading="lazy" class="link" :title="`Voir la fiche de ${j.title}`" @click="openFiche(j, true)" @error="(e) => (e.target.style.visibility = 'hidden')" />
        <div class="jb">
          <b>{{ j.title }}</b> <span class="muted small">{{ j.label }} · {{ optsLabel(j.opts) }}</span>
          <div class="small" :class="{ gain: j.status === 'done', error: j.status === 'failed' }">{{ jobLine(j) }}<span v-if="backupLine(j)" class="muted"> · {{ backupLine(j) }}</span></div>
        </div>
        <div class="ja">
          <button v-if="j.status === 'done' && !j.backupGone" title="Supprime le fichier converti et remet l'original" @click="act(j, 'revert')"><Undo2 /> Remettre l'original</button>
          <button v-if="j.status === 'failed' || j.status === 'cancelled'" @click="act(j, 'retry')"><RotateCcw /> Réessayer</button>
          <button v-if="j.status !== 'done' || j.backupGone" class="ghost icon-only" title="Retirer de l'historique" @click="act(j, 'remove')"><X /></button>
        </div>
      </div>
    </template>

    <LibraryModal v-if="fiche" :type="fiche.type" :id="fiche.id" :focus-season="fiche.season" :focus-episode="fiche.episode" @close="fiche = null" @deleted="fiche = null; loadScan(true)" />

    <!-- Conversion personnalisée -->
    <Teleport to="body">
      <div v-if="custom" class="backdrop" @click.self="custom = null">
        <div class="pop" role="dialog" aria-modal="true">
          <h3><SlidersHorizontal /> Conversion personnalisée</h3>
          <p class="muted small">{{ custom.targets.length > 1 ? `${custom.targets.length} fichiers · ${custom.targets[0].title}` : `${custom.targets[0].title} ${custom.targets[0].label}` }}</p>
          <div v-for="o in OPTS_UI" :key="o.k" class="r">
            <span>{{ o.label }}</span>
            <span v-if="o.k === 'hdr' && !customHasHdr" class="muted small">Source en SDR : pas de HDR à garder</span>
            <span v-else class="seg2">
              <button
                v-for="[v, l] in o.vals"
                :key="v"
                :class="{ a: custom.opts[o.k] === v }"
                :disabled="(o.k === 'height' && v && v >= customMaxRes) || (o.k === 'hdr' && !customHasHdr)"
                @click="custom.opts[o.k] = v"
              >{{ l }}</button>
            </span>
          </div>
          <p v-if="custom.opts.codec === 'h264' && customHasHdr" class="muted small hint">H.264 ne garde pas le HDR : la vidéo sera convertie en SDR.</p>
          <p v-if="custom.opts.codec === 'av1'" class="muted small hint">AV1 : le plus compact, mais tous les téléviseurs ne le lisent pas et l'encodage est lent sans GPU récent.</p>
          <div class="r tot"><span class="muted">Taille estimée</span><b class="gain">{{ formatBytes(customEst.before) }} → ≈ {{ formatBytes(customEst.after) }} (−{{ pctGain(customEst.before, customEst.after) }} %)</b></div>
          <div class="pa">
            <button class="ghost" @click="custom = null">Annuler</button>
            <button class="primary" @click="saveCustom">Valider</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Aperçu avant / après -->
    <Teleport to="body">
      <div v-if="pv" class="backdrop" @click.self="pv = null">
        <div class="pop wide" role="dialog" aria-modal="true">
          <h3><Eye /> Aperçu · {{ pv.item.title }} <span class="muted">{{ pv.item.label }}</span></h3>
          <p class="muted small">{{ optsLabel(pv.opts) }}</p>
          <div v-if="pv.loading" class="pvload"><div class="spinner"></div><span class="muted">Encodage d'un extrait de 20 secondes…</span></div>
          <p v-else-if="pv.error" class="error"><TriangleAlert /> {{ pv.error }}</p>
          <template v-else-if="pv.result">
            <div class="cmp">
              <img :src="pv.result.before" alt="Original" />
              <div class="after" :style="{ clipPath: `inset(0 0 0 ${pv.split}%)` }"><img :src="pv.result.after" alt="Converti" /></div>
              <div class="line" :style="{ left: `${pv.split}%` }"></div>
              <span class="lbl l">Original</span><span class="lbl r">Converti</span>
              <input v-model.number="pv.split" type="range" min="0" max="100" class="cmpr" aria-label="Comparer" />
            </div>
            <div class="pvs">
              <div><span class="muted">Taille</span><b>{{ formatBytes(pv.result.srcSize) }} → <span class="gain">≈ {{ formatBytes(pv.result.estSize) }}</span></b></div>
              <div><span class="muted">Durée estimée</span><b>≈ {{ duration(pv.result.estSeconds) }}</b></div>
              <div><span class="muted">Encodeur</span><b>{{ pv.result.encoder }}</b></div>
            </div>
          </template>
          <div class="pa"><button class="ghost" @click="pv = null">Fermer</button></div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.opt { padding-bottom: 80px; }
.sched { display: flex; align-items: center; gap: 10px; background: #182a22; color: #bfe9d3; border-radius: 10px; padding: 8px 8px 8px 14px; margin-bottom: 12px; font-size: 13.5px; }
.sched.off { background: #2c2614; color: #e9d9a8; }
.sched > .lucide { flex: none; }
.sched span { flex: 1; }
.sched button { color: inherit; white-space: nowrap; }
.bar2 { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: var(--panel); border-radius: 12px; padding: 10px 12px; margin-bottom: 12px; }
.thr { display: flex; align-items: center; gap: 10px; }
.thr input[type='range'] { width: 180px; padding: 0; accent-color: var(--accent); background: none; border: 0; }
.thr .val { min-width: 50px; font-weight: 700; color: var(--accent); }
.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
.chk input { accent-color: var(--accent); }
.q { width: 150px; }
.bar2 select { max-width: 210px; }
.sp { flex: 1; }
.spin { animation: spin 1s linear infinite; }
.sum { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 12px; }
.kpi { background: var(--panel); border-radius: 12px; padding: 12px 14px; min-width: 0; }
.kpi b { font-size: 20px; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi span { color: var(--muted); font-size: 12.5px; overflow-wrap: anywhere; }
.kpi.g b { color: var(--ok); }
.ki { width: 18px; height: 18px; flex: none; }
.empty { padding: 20px 0; }
.list { display: flex; flex-direction: column; gap: 6px; transition: opacity .2s; }
.dim { opacity: .5; }
.lh, .row { display: grid; grid-template-columns: 22px minmax(200px, 2.2fr) 110px minmax(160px, 1.6fr) minmax(200px, 1.7fr) 120px 96px; gap: 10px; align-items: center; }
.lh { color: var(--muted); font-size: 12px; font-weight: 600; padding: 0 12px; }
.row { background: var(--panel); border-radius: 10px; padding: 8px 12px; font-size: 13px; border: 1px solid transparent; }
.row.sel { border-color: #6b5212; }
.row.sub { margin-left: 34px; background: #171a21; padding: 6px 12px; }
.row input[type='checkbox'], .lh input { accent-color: var(--accent); width: 16px; height: 16px; }
.c-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.c-title img { width: 34px; height: 51px; object-fit: cover; border-radius: 5px; background: var(--panel-2); flex: none; }
.c-title img.link, .job img.link { cursor: pointer; transition: transform .12s, box-shadow .12s; }
.c-title img.link:hover, .job img.link:hover { transform: scale(1.06); box-shadow: 0 0 0 2px var(--accent); }
.c-title img.ep-poster { width: 24px; height: 36px; }
.tt b.link { cursor: pointer; }
.tt b.link:hover { color: var(--accent); text-decoration: underline; }
.tt { display: flex; flex-direction: column; min-width: 0; }
.tt b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.exp { padding: 0; display: inline-flex; align-items: center; gap: 2px; color: var(--text); text-align: left; min-width: 0; }
.exp .lucide { margin: 0; width: 16px; height: 16px; flex: none; }
.small { font-size: 12px; }
.c-choice { display: flex; gap: 4px; align-items: center; min-width: 0; }
.c-choice select { flex: 1; min-width: 0; padding: 5px 8px; font-size: 13px; }
.c-act { text-align: right; }
.c-act button { padding: 5px 8px; font-size: 12.5px; white-space: nowrap; }
.tag { display: inline-block; font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 99px; background: var(--panel-2); color: #c9cdd8; margin: 1px 3px 1px 0; white-space: nowrap; }
.tag.hd { background: #3a2f10; color: var(--accent); }
.tag.r { background: #3d1b1b; color: #ff8a8a; }
.gain { color: var(--ok); }
.okc { color: var(--ok); }
.acc { color: var(--accent); }
.bulk { position: sticky; bottom: 12px; z-index: 5; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: var(--panel-2); border: 1px solid #3a3f4d; border-radius: 12px; padding: 10px 12px; margin: 12px 0; box-shadow: 0 10px 30px #000a; font-size: 13.5px; }
.apply { display: inline-flex; gap: 6px; }
.apply select { padding: 5px 8px; }
.bulk button { white-space: nowrap; }
.ttl { font-size: 13px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; margin: 26px 0 10px; display: flex; align-items: center; gap: 8px; }
.ttl button { text-transform: none; letter-spacing: 0; font-weight: 500; }
.job { display: flex; gap: 12px; align-items: center; background: var(--panel); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; }
.job img { width: 34px; height: 51px; object-fit: cover; border-radius: 5px; background: var(--panel-2); flex: none; }
.job.past { opacity: .85; padding: 8px 12px; }
.job.past img { width: 26px; height: 39px; }
.jb { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ja { display: flex; gap: 6px; flex: none; }
.ja button { white-space: nowrap; }
/* fenêtres */
.backdrop { position: fixed; inset: 0; z-index: 40; background: #000b; display: flex; justify-content: center; align-items: flex-start; padding: 48px 16px; overflow-y: auto; }
.pop { background: var(--panel); border: 1px solid #333949; border-radius: 14px; padding: 18px; width: 100%; max-width: 520px; box-shadow: 0 20px 60px #000c; font-size: 13.5px; }
.pop.wide { max-width: 900px; }
.pop h3 { margin: 0 0 4px; font-size: 16px; display: flex; align-items: center; gap: 8px; }
.pop .r { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 10px 0; flex-wrap: wrap; }
.seg2 { display: inline-flex; background: var(--bg); border-radius: 8px; padding: 2px; flex-wrap: wrap; }
.seg2 button { padding: 5px 10px; border-radius: 6px; background: transparent; color: var(--muted); font-size: 12.5px; }
.seg2 button.a { background: var(--accent); color: #1a1300; font-weight: 700; }
.hint { margin: 4px 0; }
.tot { border-top: 1px solid #2c303b; padding-top: 10px; }
.pa { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.pvload { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 40px 0; }
.cmp { position: relative; margin-top: 10px; border-radius: 10px; overflow: hidden; background: #000; aspect-ratio: 16 / 9; }
.cmp img { width: 100%; height: 100%; object-fit: contain; display: block; }
.cmp .after { position: absolute; inset: 0; }
.cmp .line { position: absolute; top: 0; bottom: 0; width: 2px; background: #fff; box-shadow: 0 0 6px #000; pointer-events: none; }
.cmp .lbl { position: absolute; top: 8px; background: #000b; padding: 2px 8px; border-radius: 99px; font-size: 12px; font-weight: 700; }
.cmp .lbl.l { left: 8px; }
.cmp .lbl.r { right: 8px; }
.cmpr { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: ew-resize; margin: 0; }
.pvs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 12px; }
.pvs div { background: var(--panel-2); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; }
.pvs .muted { font-size: 12px; }

@media (max-width: 1100px) {
  .lh { display: none; }
  .row { grid-template-columns: 22px 1fr auto; grid-template-areas: 'ck title size' 'ck cur cur' 'ck choice choice' 'ck after act'; row-gap: 6px; }
  .row > input { grid-area: ck; align-self: start; margin-top: 4px; }
  .row .c-title { grid-area: title; }
  .row .c-size { grid-area: size; text-align: right; }
  .row .c-cur { grid-area: cur; }
  .row .c-choice { grid-area: choice; }
  .row .c-after { grid-area: after; }
  .row .c-act { grid-area: act; }
  .row.sub { margin-left: 16px; }
  .sum { grid-template-columns: repeat(2, 1fr); }
}
@media (max-width: 560px) {
  .thr { width: 100%; }
  .thr input[type='range'] { flex: 1; width: auto; }
  .bar2 select, .q { flex: 1; min-width: 0; }
  .kpi b { font-size: 17px; }
  .job { flex-wrap: wrap; }
  .ja { width: 100%; justify-content: flex-end; }
  .pvs { grid-template-columns: 1fr; }
  .per { display: none; }
  .bulk .ghost { display: none; }
  .bulk { gap: 8px; padding: 8px 10px; }
  .bulk > span:first-child { width: 100%; }
  .bulk .apply, .bulk .sp { display: none; }
  .bulk .now span { display: none; }
  .bulk .primary { flex: 1; }
}
/* au-dessus de la barre de navigation du bas (téléphone) */
@media (max-width: 720px) {
  .bulk { bottom: calc(80px + env(safe-area-inset-bottom)); }
}
</style>
