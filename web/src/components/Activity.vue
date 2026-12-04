<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { api, session } from '../api.js';
import { formatBytes, relDate, duration } from '../util.js';
import LibraryModal from './LibraryModal.vue';
import { historyIcon } from '../icons.js';
import { TriangleAlert, ArrowDown, ArrowUp, RotateCcw, SearchX, Search, PartyPopper, Pause, Play, Trash2, EllipsisVertical, Magnet, Turtle, HardDrive, ExternalLink } from 'lucide-vue-next';

const tab = ref('queue');
const filter = ref('all');
const menu = ref(null); // téléchargement dont le menu ⋮ est ouvert (téléphone)
const confirmDel = ref(null); // téléchargement en attente de confirmation de suppression
const delFiles = ref(true);
const data = ref(null);
const missing = ref(null);
const error = ref('');
const busy = ref(new Set());
const toast = ref('');
const openItem = ref(null);
let timer;

const canManage = computed(() => session.permissions.canAdd);

async function load() {
  try {
    data.value = await api.activity();
    error.value = '';
  } catch (e) {
    error.value = e.message;
  }
}
async function loadMissing() {
  try {
    missing.value = await api.missing();
  } catch (e) {
    error.value = e.message;
  }
}
onMounted(() => {
  load();
  timer = setInterval(() => tab.value === 'queue' && load(), 5000);
});
onUnmounted(() => clearInterval(timer));

function selectTab(t) {
  tab.value = t;
  if (t === 'missing' && !missing.value) loadMissing();
}

let toastTimer;
function flash(m) {
  toast.value = m;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 3500);
}

async function run(key, fn, msg) {
  busy.value = new Set([...busy.value, key]);
  try {
    await fn();
    flash(msg);
    await load();
  } catch (e) {
    flash(`⚠ ${e.message}`);
  } finally {
    const b = new Set(busy.value);
    b.delete(key);
    busy.value = b;
  }
}

const queueAction = (q, action) =>
  run(`q-${q.type}-${q.queueId}-${action}`, () => api.queueAction(q.type, q.queueId, action), {
    retry: 'Nouvelle tentative d\'import demandée',
    remove: 'Retiré de la file et du client de téléchargement',
    blocklist: 'Release écartée, nouvelle recherche lancée',
  }[action]);

const searchMissing = (type) =>
  run(`miss-${type}`, () => api.searchMissing(type), `Recherche de tous les ${type === 'tv' ? 'épisodes' : 'films'} manquants lancée`);

// ─── Téléchargements ───
const GROUP = { downloading: 'active', checking: 'active', stalled: 'problem', queued: 'active', paused: 'paused', seeding: 'done', done: 'done', error: 'problem', import: 'problem' };
const FILTERS = [
  ['all', 'Tous'],
  ['active', 'En cours'],
  ['done', 'Terminés'],
  ['paused', 'En pause'],
  ['problem', 'Problèmes'],
];
const downloads = computed(() => data.value?.downloads || []);
const counts = computed(() => {
  const c = { all: downloads.value.length };
  for (const d of downloads.value) c[GROUP[d.kind]] = (c[GROUP[d.kind]] || 0) + 1;
  return c;
});
const shown = computed(() => (filter.value === 'all' ? downloads.value : downloads.value.filter((d) => GROUP[d.kind] === filter.value)));
const can = computed(() => data.value?.can || {});

const IMPORT_LABEL = { importBlocked: 'Import bloqué', importPending: 'Import en attente', importing: 'Import…', failedPending: 'Échec', failed: 'Échec', warning: 'Attention' };
function stateOf(d) {
  if (d.kind === 'import') return { cls: 'miss', label: IMPORT_LABEL[d.queueState] || 'Problème d\'import' };
  if (d.kind === 'error') return { cls: 'miss', label: 'Erreur' };
  if (d.kind === 'stalled') return { cls: 'miss', label: d.progress > 0 ? 'Bloqué' : 'Recherche de sources' };
  if (d.kind === 'queued') return { cls: 'off', label: 'En file' };
  if (d.kind === 'paused') return { cls: 'off', label: 'En pause' };
  if (d.kind === 'checking') return { cls: 'dl', label: 'Vérification…' };
  if (d.kind === 'seeding') return { cls: 'seed', label: 'En partage' };
  if (d.kind === 'done') return { cls: 'ok', label: 'Terminé' };
  if (d.queueState && IMPORT_LABEL[d.queueState]) return { cls: 'dl', label: IMPORT_LABEL[d.queueState] };
  return { cls: 'dl', label: `${Math.floor(d.progress * 100)} %${d.eta ? ` · ${duration(d.eta)}` : ''}` };
}
const showBar = (d) => !['seeding', 'done', 'import'].includes(d.kind) || d.progress < 1;
const isPaused = (d) => ['paused', 'done'].includes(d.kind);
function meta(d, short) {
  const parts = short ? [] : [d.source || (d.hash ? 'qBittorrent' : d.client), d.quality, d.category && !d.source ? d.category : ''];
  parts.push(d.size ? formatBytes(d.size) : '');
  if (d.dlspeed) parts.push(`↓ ${formatBytes(d.dlspeed)}/s`);
  if (d.upspeed && !short) parts.push(`↑ ${formatBytes(d.upspeed)}/s`);
  if (d.kind === 'seeding' && d.ratio != null) parts.push(`ratio ${d.ratio.toFixed(2).replace('.', ',')}`);
  if (d.kind === 'stalled' && d.seedsTotal != null) parts.push(`${d.seeds} source${d.seeds > 1 ? 's' : ''} sur ${d.seedsTotal}`);
  if (short && d.eta && d.kind === 'downloading') parts.push(duration(d.eta));
  return parts.filter(Boolean).join(' · ');
}
function open(d) {
  if (d.libraryId) openItem.value = { type: d.type, id: d.libraryId };
}

const torrentAction = (d, action, body, msg) =>
  run(`t-${d.key}-${action}`, () => api.torrentAction(d.hash, action, body), msg);
const togglePause = (d) => (isPaused(d) ? torrentAction(d, 'resume', null, 'Téléchargement repris') : torrentAction(d, 'pause', null, 'Téléchargement mis en pause'));
function askDelete(d) {
  menu.value = null;
  delFiles.value = can.value.deleteFiles !== false;
  confirmDel.value = d.key;
}
async function doDelete(d) {
  confirmDel.value = null;
  await torrentAction(d, 'delete', { deleteFiles: delFiles.value }, delFiles.value ? 'Téléchargement et fichiers supprimés' : 'Téléchargement retiré de qBittorrent');
}
const pauseAll = () => run('all-pause', () => api.torrentAction('all', 'pause'), 'Tous les téléchargements sont en pause');
const resumeAll = () => run('all-resume', () => api.torrentAction('all', 'resume'), 'Téléchargements repris');
const altSpeed = () =>
  run('altspeed', () => api.torrentAction('all', 'altspeed'), data.value?.transfer?.altSpeed ? 'Vitesse normale' : 'Vitesse réduite activée');
const allPaused = computed(() => downloads.value.some((d) => d.hash) && downloads.value.filter((d) => d.hash && GROUP[d.kind] === 'active').length === 0);
function closeMenus(e) {
  if (!e.target.closest?.('.menuwrap')) menu.value = null;
}
onMounted(() => document.addEventListener('click', closeMenus));
onUnmounted(() => document.removeEventListener('click', closeMenus));
const isBusy = (k) => busy.value.has(k);
</script>

<template>
  <section>
    <div class="head">
      <h1>Activité</h1>
      <div v-if="data?.transfer" class="speed">
        <span class="pill"><ArrowDown /> <b class="d">{{ formatBytes(data.transfer.dl) }}/s</b> <ArrowUp /> <b class="u">{{ formatBytes(data.transfer.up) }}/s</b></span>
        <span v-if="data.transfer.freeSpace != null" class="pill muted hide-m" title="Espace libre sur le disque de qBittorrent"><HardDrive /> {{ formatBytes(data.transfer.freeSpace) }} libres</span>
        <template v-if="can.pause">
          <button class="small hide-m" :class="{ on: data.transfer.altSpeed }" :disabled="isBusy('altspeed')" title="Limites de vitesse alternatives de qBittorrent" @click="altSpeed"><Turtle />Vitesse réduite</button>
          <button v-if="allPaused" class="small hide-m" :disabled="isBusy('all-resume')" @click="resumeAll"><Play />Tout reprendre</button>
          <button v-else class="small hide-m" :disabled="isBusy('all-pause')" @click="pauseAll"><Pause />Tout suspendre</button>
        </template>
      </div>
    </div>
    <div class="seg">
      <button :class="{ active: tab === 'queue' }" @click="selectTab('queue')">Téléch<span class="hide-m">argements</span><span class="show-m">.</span><template v-if="data"> ({{ downloads.length }})</template></button>
      <button :class="{ active: tab === 'history' }" @click="selectTab('history')">Historique</button>
      <button :class="{ active: tab === 'missing' }" @click="selectTab('missing')">Manquants<template v-if="missing"> ({{ missing.totals.tv + missing.totals.movie }})</template></button>
    </div>

    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-for="a in data?.alerts || []" :key="a.text" class="alert" :class="a.level"><TriangleAlert /> {{ a.text }}</div>
    <div v-if="!data && !error" class="spinner"></div>

    <!-- Téléchargements -->
    <template v-if="data && tab === 'queue'">
      <div v-if="downloads.length" class="filters">
        <template v-for="[k, l] in FILTERS" :key="k">
          <button v-if="k === 'all' || counts[k]" class="chipbtn" :class="{ active: filter === k }" @click="filter = k">{{ l }} {{ counts[k] || 0 }}</button>
        </template>
      </div>
      <p v-if="!data.qbittorrent" class="muted small">qBittorrent n'est pas configuré ou ne répond pas : seule la file Sonarr / Radarr est affichée.</p>
      <p v-if="!shown.length" class="muted">{{ downloads.length ? 'Aucun téléchargement dans ce filtre.' : 'Rien en cours de téléchargement.' }}</p>
      <div v-for="d in shown" :key="d.key" class="dlrow" :class="{ menuopen: menu === d.key }" tabindex="0" @keydown.enter.self="open(d)">
        <div class="poster" :class="{ link: d.libraryId }" @click="open(d)">
          <img v-if="d.poster" :src="d.poster" alt="" loading="lazy" @error="(e) => (e.target.style.display = 'none')" />
          <Magnet v-else />
        </div>
        <div class="body">
          <div class="l1">
            <span class="title" :title="d.name">
              <b :class="{ link: d.libraryId }" @click="open(d)">{{ d.title }}</b><span v-if="d.subtitle" class="muted sub"> · {{ d.subtitle }}</span>
            </span>
            <span class="state" :class="stateOf(d).cls">{{ stateOf(d).label }}</span>
          </div>
          <div v-for="m in d.messages" :key="m" class="msg"><TriangleAlert /> {{ m }}</div>
          <div v-if="showBar(d)" class="progress"><i :style="{ width: `${d.progress * 100}%`, background: ['stalled', 'error'].includes(d.kind) ? '#ff8a8a' : 'var(--accent-2)' }"></i></div>
          <small class="muted meta">{{ meta(d) }}</small>
          <small class="muted meta-m">{{ meta(d, true) }}</small>
          <div v-if="confirmDel === d.key" class="confirm">
            <span>Supprimer ce téléchargement ?</span>
            <label><input v-model="delFiles" type="checkbox" /> avec les fichiers</label>
            <button class="btn-danger small" :disabled="isBusy(`t-${d.key}-delete`)" @click="doDelete(d)">Supprimer</button>
            <button class="small" @click="confirmDel = null">Annuler</button>
          </div>
        </div>
        <div class="acts">
          <template v-if="can.manage && d.queueId">
            <button v-if="d.kind === 'import'" class="small" :disabled="isBusy(`q-${d.type}-${d.queueId}-retry`)" @click="queueAction(d, 'retry')"><RotateCcw />Réessayer</button>
            <button v-if="['import', 'stalled', 'error'].includes(d.kind)" class="small" :disabled="isBusy(`q-${d.type}-${d.queueId}-blocklist`)" title="Écarter cette release et en chercher une autre" @click="queueAction(d, 'blocklist')"><SearchX />Autre release</button>
          </template>
          <button v-if="d.hash && can.pause && d.kind !== 'import'" class="ib" :disabled="isBusy(`t-${d.key}-pause`) || isBusy(`t-${d.key}-resume`)" :title="isPaused(d) ? 'Reprendre' : 'Pause'" @click="togglePause(d)">
            <Play v-if="isPaused(d)" /><Pause v-else />
          </button>
          <button v-if="d.hash && can.remove" class="ib btn-danger" title="Supprimer" @click="askDelete(d)"><Trash2 /></button>
          <button v-else-if="!d.hash && can.manage && d.queueId" class="ib btn-danger" title="Retirer de la file" @click="queueAction(d, 'remove')"><Trash2 /></button>
        </div>
        <div class="menuwrap">
          <button class="ib" title="Actions" @click="menu = menu === d.key ? null : d.key"><EllipsisVertical /></button>
          <div v-if="menu === d.key" class="menu" @click="menu = null">
            <button v-if="d.hash && can.pause && d.kind !== 'import'" @click="togglePause(d)"><Play v-if="isPaused(d)" /><Pause v-else />{{ isPaused(d) ? 'Reprendre' : 'Pause' }}</button>
            <template v-if="can.manage && d.queueId">
              <button v-if="d.kind === 'import'" @click="queueAction(d, 'retry')"><RotateCcw />Réessayer l'import</button>
              <button v-if="['import', 'stalled', 'error'].includes(d.kind)" @click="queueAction(d, 'blocklist')"><SearchX />Autre release</button>
            </template>
            <button v-if="d.libraryId" @click="open(d)"><ExternalLink />Ouvrir la fiche</button>
            <button v-if="d.hash && can.remove" class="danger" @click.stop="askDelete(d)"><Trash2 />Supprimer…</button>
            <button v-else-if="!d.hash && can.manage && d.queueId" class="danger" @click="queueAction(d, 'remove')"><Trash2 />Retirer de la file</button>
          </div>
        </div>
      </div>
    </template>

    <!-- Historique -->
    <template v-if="data && tab === 'history'">
      <p v-if="!data.recent.length" class="muted">Aucun événement récent.</p>
      <div v-for="(h, i) in data.recent" :key="i" class="it" tabindex="0" @click="openItem = { type: h.type, id: h.libraryId }">
        <component :is="historyIcon(h.kind)" class="hicon" />
        <div class="t">
          <b>{{ h.title }}</b> <span class="muted">· {{ h.label }}</span>
          <small class="muted">{{ relDate(h.date) }}<template v-if="h.quality"> · {{ h.quality }}</template> · {{ h.source }}</small>
        </div>
        <span class="state" :class="h.kind === 'downloadFolderImported' ? 'ok' : h.kind === 'downloadFailed' ? 'miss' : 'dl'">
          {{ h.kind === 'downloadFolderImported' ? 'Importé' : h.kind === 'downloadFailed' ? 'Échec' : 'Envoyé' }}
        </span>
      </div>
    </template>

    <!-- Manquants -->
    <template v-if="tab === 'missing'">
      <div v-if="!missing" class="spinner"></div>
      <template v-else>
        <div v-for="t in ['tv', 'movie']" :key="t">
          <div v-if="missing[t].length" class="mh">
            <h3>{{ t === 'tv' ? `Épisodes (${missing.totals.tv})` : `Films (${missing.totals.movie})` }}</h3>
            <button v-if="canManage" class="primary" :disabled="isBusy(`miss-${t}`)" @click="searchMissing(t)"><Search />Tout rechercher</button>
          </div>
          <div v-for="m in missing[t]" :key="m.episodeId || m.libraryId" class="it" tabindex="0" @click="openItem = { type: t, id: m.libraryId }">
            <div class="t">
              <b>{{ m.title }}</b> <span class="muted">· {{ m.subtitle }}</span>
              <small v-if="m.date" class="muted">diffusé {{ relDate(m.date) }}</small>
            </div>
            <span class="state miss">Manquant</span>
          </div>
        </div>
        <p v-if="!missing.tv.length && !missing.movie.length" class="muted"><PartyPopper /> Rien ne manque</p>
        <p v-if="missing.totals.tv > missing.tv.length" class="muted small">Seuls les {{ missing.tv.length }} épisodes les plus récents sont affichés.</p>
      </template>
    </template>

    <LibraryModal v-if="openItem && openItem.id" :type="openItem.type" :id="openItem.id" @close="openItem = null" @changed="load" @deleted="openItem = null; load()" />
    <Transition name="fade"><div v-if="toast" class="toast"><TriangleAlert v-if="toast.startsWith('⚠')" />{{ toast.replace(/^⚠ /, '') }}</div></Transition>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; margin: 20px 0 12px; }
h1 { font-size: 22px; margin: 0; }
.seg { margin-bottom: 12px; flex-wrap: wrap; }
.small { font-size: 12.5px; }
.alert { background: #3a2a10; color: #ffd38a; border-radius: 10px; padding: 9px 12px; font-size: 13px; margin-bottom: 8px; max-width: 860px; }
.alert.error { background: #3a1d1d; color: #ff9b9b; }
.speed { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.pill { background: var(--panel); border-radius: 99px; padding: 5px 13px; font-size: 13px; display: inline-flex; align-items: center; gap: 4px; }
.pill b { font-weight: 600; }
.pill b.d { color: #9db8ff; margin-right: 6px; }
.pill b.u { color: #6fe0e8; }
button.small { font-size: 12.5px; padding: 5px 10px; display: inline-flex; align-items: center; gap: 5px; }
button.on { background: #3a2f10; color: var(--accent); }
.state.seed { background: #123a3d; color: #6fe0e8; }
.show-m { display: none; }
.filters { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.dlrow { position: relative; display: flex; gap: 12px; align-items: center; background: var(--panel); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; max-width: 1100px; }
.dlrow .poster { width: 42px; height: 63px; flex: none; border-radius: 6px; background: var(--panel-2); overflow: hidden; display: flex; align-items: center; justify-content: center; color: var(--muted); }
.dlrow .poster img { width: 100%; height: 100%; object-fit: cover; }
.dlrow .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.l1 { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.title { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.meta, .meta-m { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; }
.meta-m { display: none; }
.acts { display: flex; gap: 6px; flex: none; align-items: center; }
.ib { width: 32px; height: 32px; padding: 0; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.menuwrap { display: none; position: relative; flex: none; }
.menu { position: absolute; right: 0; top: 36px; z-index: 20; background: var(--panel-2); border-radius: 10px; box-shadow: 0 8px 28px #000a; padding: 4px; min-width: 200px; display: flex; flex-direction: column; }
.menu button { background: transparent; text-align: left; display: flex; align-items: center; gap: 8px; padding: 9px 10px; }
.menu button.danger { color: #ff9b9b; }
.confirm { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; background: #2a1618; border-radius: 8px; padding: 6px 10px; }
.confirm label { display: inline-flex; gap: 5px; align-items: center; color: var(--muted); }
.link { cursor: pointer; }
b.link:hover { color: var(--accent); }
.msg { font-size: 12.5px; color: #ff9b9b; }
@media (max-width: 720px) {
  .hide-m { display: none !important; }
  .show-m { display: inline; }
  .dlrow { padding: 9px 10px; gap: 10px; }
  .dlrow .poster { width: 36px; height: 54px; }
  .title .sub { display: none; }
  .meta { display: none; }
  .meta-m { display: block; }
  .acts { display: none; }
  .menuwrap { display: block; }
  .menuopen { z-index: 5; }
}
h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 18px 0 8px; }
.mh { display: flex; justify-content: space-between; align-items: center; max-width: 860px; }
.it { display: flex; gap: 12px; align-items: center; background: var(--panel); border-radius: 10px; padding: 9px 12px; margin-bottom: 6px; cursor: pointer; max-width: 860px; }
.it:hover { background: var(--panel-2); }
.t { flex: 1; min-width: 0; }
.t small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; }
.hicon { width: 20px; text-align: center; flex: none; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
