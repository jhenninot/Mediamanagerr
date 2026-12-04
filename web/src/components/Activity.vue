<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { api, session } from '../api.js';
import { formatBytes, relDate, duration } from '../util.js';
import LibraryModal from './LibraryModal.vue';
import { historyIcon } from '../icons.js';
import { TriangleAlert, ArrowDown, ArrowUp, RotateCcw, SearchX, Search, PartyPopper } from 'lucide-vue-next';

const tab = ref('queue');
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
  run(`${q.type}-${q.id}-${action}`, () => api.queueAction(q.type, q.id, action), {
    retry: 'Nouvelle tentative d\'import demandée',
    remove: 'Retiré de la file et du client de téléchargement',
    blocklist: 'Release écartée, nouvelle recherche lancée',
  }[action]);

const searchMissing = (type) =>
  run(`miss-${type}`, () => api.searchMissing(type), `Recherche de tous les ${type === 'tv' ? 'épisodes' : 'films'} manquants lancée`);

const problem = (q) => q.health !== 'ok' || ['importBlocked', 'failedPending', 'failed'].includes(q.state);
const stateLabel = (q) =>
  ({
    importBlocked: 'Import bloqué',
    importPending: 'Import en attente',
    importing: 'Import…',
    failedPending: 'Échec',
    failed: 'Échec',
  })[q.state] ||
  ({ queued: 'En attente', paused: 'En pause', delay: 'Différé', completed: 'Terminé', warning: 'Attention', failed: 'Échec' })[q.status] ||
  null;
const isBusy = (k) => busy.value.has(k);
</script>

<template>
  <section>
    <div class="head">
      <h1>Activité</h1>
      <span v-if="data?.transfer" class="muted small">qBittorrent <ArrowDown /> {{ formatBytes(data.transfer.dl) }}/s · <ArrowUp /> {{ formatBytes(data.transfer.up) }}/s</span>
    </div>
    <div class="seg">
      <button :class="{ active: tab === 'queue' }" @click="selectTab('queue')">File d'attente<template v-if="data"> ({{ data.queue.length }})</template></button>
      <button :class="{ active: tab === 'history' }" @click="selectTab('history')">Historique</button>
      <button :class="{ active: tab === 'missing' }" @click="selectTab('missing')">Manquants<template v-if="missing"> ({{ missing.totals.tv + missing.totals.movie }})</template></button>
    </div>

    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-for="a in data?.alerts || []" :key="a.text" class="alert" :class="a.level"><TriangleAlert /> {{ a.text }}</div>
    <div v-if="!data && !error" class="spinner"></div>

    <!-- File d'attente -->
    <template v-if="data && tab === 'queue'">
      <p v-if="!data.queue.length && !data.otherTorrents.length" class="muted">Rien en cours de téléchargement.</p>
      <div v-for="q in data.queue" :key="`${q.type}-${q.id}`" class="q">
        <div class="qh">
          <b class="link" tabindex="0" @click="openItem = { type: q.type, id: q.type === 'movie' ? q.movieId : q.seriesId }">{{ q.title }}</b>
          <span class="state" :class="problem(q) ? 'miss' : q.progress >= 1 ? 'ok' : 'dl'">
            {{ stateLabel(q) || `${Math.round(q.progress * 100)} %` }}<template v-if="!stateLabel(q) && q.timeleft"> · {{ duration(q.timeleft) }}</template>
          </span>
        </div>
        <div v-if="!problem(q)" class="progress"><i :style="{ width: `${q.progress * 100}%`, background: 'var(--accent-2)' }"></i></div>
        <small class="muted">
          {{ q.type === 'movie' ? 'Radarr' : 'Sonarr' }}<template v-if="q.episodeTitle"> · {{ q.episodeTitle }}</template> · {{ q.quality }} · {{ formatBytes(q.size) }}<template v-if="q.client"> · {{ q.client }}</template>
        </small>
        <div v-for="m in q.messages" :key="m" class="msg">{{ m }}</div>
        <div v-if="canManage" class="qa">
          <button v-if="problem(q)" :disabled="isBusy(`${q.type}-${q.id}-retry`)" @click="queueAction(q, 'retry')"><RotateCcw />Réessayer</button>
          <button :disabled="isBusy(`${q.type}-${q.id}-blocklist`)" title="Écarter cette release et en chercher une autre" @click="queueAction(q, 'blocklist')"><SearchX />Autre release</button>
          <button class="btn-danger" :disabled="isBusy(`${q.type}-${q.id}-remove`)" @click="queueAction(q, 'remove')">Retirer</button>
        </div>
      </div>

      <template v-if="data.otherTorrents.length">
        <h3>Autres torrents qBittorrent</h3>
        <div v-for="t in data.otherTorrents" :key="t.hash" class="q">
          <div class="qh"><span class="tname" :title="t.name">{{ t.name }}</span><span class="muted small">{{ (t.progress * 100).toFixed(1) }} %</span></div>
          <div class="progress"><i :style="{ width: `${t.progress * 100}%`, background: 'var(--accent-2)' }"></i></div>
          <small class="muted">{{ formatBytes(t.size) }}<template v-if="t.dlspeed"> · <ArrowDown /> {{ formatBytes(t.dlspeed) }}/s</template><template v-if="t.category"> · {{ t.category }}</template></small>
        </div>
      </template>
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
.q { background: var(--panel); border-radius: 12px; padding: 11px 13px; margin-bottom: 8px; max-width: 860px; display: flex; flex-direction: column; gap: 6px; }
.qh { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.link { cursor: pointer; }
.link:hover { color: var(--accent); }
.tname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.msg { font-size: 12.5px; color: #ff9b9b; }
.qa { display: flex; gap: 6px; flex-wrap: wrap; }
.qa button { font-size: 12.5px; padding: 5px 10px; }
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
