<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { api, session } from '../api.js';
import { formatBytes, relDate } from '../util.js';
import LibraryModal from './LibraryModal.vue';
import Optimize from './Optimize.vue';
import { TriangleAlert, List, LayoutGrid, RefreshCw, Gauge } from 'lucide-vue-next';

const type = ref(localStorageGet('mm-lib-type') || 'tv');
// « Optimiser l'espace » : réservé aux administrateurs
if (type.value === 'optimize' && !session.user?.isAdmin) type.value = 'tv';
const optimizing = computed(() => type.value === 'optimize');
const data = ref({});
const loading = ref(false);
const error = ref('');
const filter = ref('all');
const query = ref('');
const sort = ref('added');
const layout = ref(localStorageGet('mm-lib-layout') || 'grid');
const openId = ref(null);

function localStorageGet(k) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function localStorageSet(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* navigation privée */
  }
}

const isTv = computed(() => type.value === 'tv');
const target = computed(() => (isTv.value ? 'Sonarr' : 'Radarr'));
const current = computed(() => data.value[type.value]);

async function load(force = false) {
  if (optimizing.value || (current.value && !force)) return;
  loading.value = true;
  error.value = '';
  try {
    data.value = { ...data.value, [type.value]: await api.library(type.value) };
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => load());
watch(type, (t) => {
  localStorageSet('mm-lib-type', t);
  filter.value = 'all';
  load();
});
watch(layout, (l) => localStorageSet('mm-lib-layout', l));

const filters = computed(() => {
  const items = current.value?.items || [];
  const count = (fn) => items.filter(fn).length;
  const list = [
    { key: 'all', label: 'Tout', n: items.length },
    { key: 'miss', label: 'Manquants', n: count((i) => i.badge.kind === 'miss') },
    { key: 'dl', label: 'En téléchargement', n: count((i) => i.badge.kind === 'dl') },
  ];
  if (isTv.value) {
    list.push({ key: 'airing', label: 'En cours de diffusion', n: count((i) => !i.ended) });
    list.push({ key: 'ended', label: 'Terminées', n: count((i) => i.ended) });
  } else {
    list.push({ key: 'ok', label: 'Disponibles', n: count((i) => i.badge.kind === 'ok') });
    list.push({ key: 'next', label: 'Pas encore sortis', n: count((i) => i.badge.kind === 'next') });
  }
  list.push({ key: 'off', label: isTv.value ? 'Non surveillées' : 'Non surveillés', n: count((i) => !i.monitored) });
  return list;
});

const items = computed(() => {
  let list = current.value?.items || [];
  const f = filter.value;
  if (f === 'airing') list = list.filter((i) => !i.ended);
  else if (f === 'ended') list = list.filter((i) => i.ended);
  else if (f === 'off') list = list.filter((i) => !i.monitored);
  else if (f !== 'all') list = list.filter((i) => i.badge.kind === f);
  if (query.value) {
    const q = query.value.toLowerCase();
    list = list.filter((i) => i.title.toLowerCase().includes(q));
  }
  const sorters = {
    added: (a, b) => Date.parse(b.added || 0) - Date.parse(a.added || 0),
    title: (a, b) => a.sortTitle.localeCompare(b.sortTitle, 'fr'),
    size: (a, b) => (b.sizeOnDisk || 0) - (a.sizeOnDisk || 0),
    year: (a, b) => (b.year || 0) - (a.year || 0),
    missing: (a, b) => b.episodeCount - b.episodeFileCount - (a.episodeCount - a.episodeFileCount),
  };
  return [...list].sort(sorters[sort.value] || sorters.added);
});

function pct(i) {
  if (!isTv.value) return i.hasFile ? 100 : 0;
  return i.episodeCount ? Math.round((100 * i.episodeFileCount) / i.episodeCount) : 0;
}
const barColor = { ok: 'var(--ok)', miss: '#ff8a8a', dl: '#9db8ff', off: '#6b7080', next: 'var(--accent)' };

function badgeText(b) {
  return b.date ? `${b.label} · ${relDate(b.date)}` : b.label;
}

function goSettings() {
  location.hash = 'settings';
}
function onChanged() {
  load(true);
}
function onDeleted() {
  openId.value = null;
  load(true);
}
</script>

<template>
  <section>
    <div class="head">
      <h1>Ma bibliothèque</h1>
      <div class="seg">
        <button :class="{ active: isTv }" @click="type = 'tv'">Séries (Sonarr)</button>
        <button :class="{ active: type === 'movie' }" @click="type = 'movie'">Films (Radarr)</button>
        <button v-if="session.user?.isAdmin" :class="{ active: optimizing }" title="Réduire la taille des gros fichiers (conversion)" @click="type = 'optimize'"><Gauge /> Optimiser l'espace</button>
      </div>
    </div>

    <Optimize v-if="optimizing" @settings="goSettings" />
    <template v-else>

    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>

    <div v-if="current" class="stats">
      <div class="stat"><b>{{ current.stats.total }}</b><span>{{ isTv ? 'séries suivies' : 'films' }}</span></div>
      <div v-if="isTv" class="stat">
        <b>{{ current.stats.episodes.toLocaleString('fr-FR') }}</b>
        <span>épisodes sur {{ current.stats.episodesWanted.toLocaleString('fr-FR') }} ({{ current.stats.episodesWanted ? Math.round((100 * current.stats.episodes) / current.stats.episodesWanted) : 100 }} %)</span>
      </div>
      <div v-else class="stat"><b>{{ current.stats.available }}</b><span>disponibles</span></div>
      <div class="stat clickable" tabindex="0" @click="filter = 'miss'"><b class="red">{{ current.stats.missing }}</b><span>{{ isTv ? 'épisodes manquants' : 'films manquants' }}</span></div>
      <div class="stat clickable" tabindex="0" @click="filter = 'dl'"><b class="blue">{{ current.stats.downloading }}</b><span>en téléchargement</span></div>
      <div class="stat"><b>{{ formatBytes(current.stats.size) }}</b><span>utilisés<template v-if="current.stats.free != null"> · {{ formatBytes(current.stats.free) }} libres</template></span></div>
    </div>

    <div v-if="current" class="tools">
      <div class="chips">
        <button v-for="f in filters" :key="f.key" class="chipbtn" :class="{ active: filter === f.key }" @click="filter = f.key">
          {{ f.label }} <span v-if="f.key !== 'all'">({{ f.n }})</span>
        </button>
      </div>
      <div class="right">
        <input v-model="query" type="search" :placeholder="`Rechercher dans ${target}…`" />
        <select v-model="sort">
          <option value="added">Ajout récent</option>
          <option value="title">Titre</option>
          <option value="year">Année</option>
          <option value="size">Taille</option>
          <option v-if="isTv" value="missing">Manquants</option>
        </select>
        <button class="icon-only" :title="layout === 'grid' ? 'Affichage en liste' : 'Affichage en grille'" @click="layout = layout === 'grid' ? 'list' : 'grid'"><List v-if="layout === 'grid'" /><LayoutGrid v-else /></button>
        <button class="icon-only" :disabled="loading" title="Actualiser" @click="load(true)"><RefreshCw /></button>
      </div>
    </div>

    <div v-if="loading && !current" class="spinner"></div>
    <p v-else-if="current && !items.length" class="muted">Aucun titre avec ces filtres.</p>

    <div v-if="layout === 'grid'" class="grid" :class="{ dim: loading }">
      <article v-for="i in items" :key="i.id" class="card" tabindex="0" @click="openId = i.id">
        <div class="poster">
          <img :src="i.poster" :alt="i.title" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
          <span class="state badge" :class="i.badge.kind">{{ badgeText(i.badge) }}</span>
        </div>
        <div class="body">
          <b class="title">{{ i.title }}</b>
          <div class="muted small">
            {{ i.year }}<template v-if="isTv"> · {{ i.seasonCount }} saison{{ i.seasonCount > 1 ? 's' : '' }}</template> · {{ formatBytes(i.sizeOnDisk) }}
          </div>
          <div class="progress"><i :style="{ width: `${pct(i)}%`, background: barColor[i.badge.kind] }"></i></div>
          <div class="muted small">
            <template v-if="isTv">{{ i.episodeFileCount }}/{{ i.episodeCount }} épisodes</template>
            <template v-else>{{ i.quality || (i.hasFile ? 'Fichier présent' : 'Pas de fichier') }}</template>
          </div>
        </div>
      </article>
    </div>

    <div v-else class="rows" :class="{ dim: loading }">
      <div v-for="i in items" :key="i.id" class="row" tabindex="0" @click="openId = i.id">
        <img :src="i.poster" alt="" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
        <div class="rt">
          <b>{{ i.title }}</b> <span class="muted">{{ i.year }}</span>
          <div class="muted small">
            <template v-if="isTv">{{ i.network }} · {{ i.episodeFileCount }}/{{ i.episodeCount }} épisodes</template>
            <template v-else>{{ i.quality || '—' }}</template>
            · {{ formatBytes(i.sizeOnDisk) }} · {{ i.qualityProfile }}
          </div>
        </div>
        <span class="state" :class="i.badge.kind">{{ badgeText(i.badge) }}</span>
      </div>
    </div>

    <LibraryModal v-if="openId" :type="type" :id="openId" @close="openId = null" @changed="onChanged" @deleted="onDeleted" />
    </template>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin: 20px 0 14px; }
h1 { font-size: 22px; margin: 0; }
.stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 14px; }
.stat { background: var(--panel); border-radius: 12px; padding: 12px 14px; }
.stat.clickable { cursor: pointer; }
.stat b { display: block; font-size: 22px; }
.stat span { color: var(--muted); font-size: 12.5px; }
.red { color: #ff8a8a; }
.blue { color: #9db8ff; }
.tools { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.chips, .right { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.right input { width: 200px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; transition: opacity .2s; }
.dim { opacity: .5; }
.card { background: var(--panel); border-radius: 12px; overflow: hidden; cursor: pointer; transition: transform .15s; }
.card:hover { transform: translateY(-2px); }
.poster { position: relative; aspect-ratio: 2 / 3; background: var(--panel-2); }
.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.badge { position: absolute; left: 8px; top: 8px; max-width: calc(100% - 16px); overflow: hidden; text-overflow: ellipsis; }
.body { padding: 9px 11px 11px; display: flex; flex-direction: column; gap: 5px; }
.title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.small { font-size: 12px; }
.rows { display: flex; flex-direction: column; gap: 6px; }
.row { display: flex; align-items: center; gap: 12px; background: var(--panel); border-radius: 10px; padding: 8px 12px 8px 8px; cursor: pointer; }
.row img { width: 40px; height: 60px; object-fit: cover; border-radius: 6px; background: var(--panel-2); flex: none; }
.rt { flex: 1; min-width: 0; }
@media (max-width: 900px) { .stats { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 560px) {
  .stats { grid-template-columns: repeat(2, 1fr); }
  .grid { grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .right input { flex: 1; width: auto; }
  .chips { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }
  .chipbtn { white-space: nowrap; }
}
</style>
