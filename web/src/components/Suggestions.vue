<script setup>
import { ref, computed, onMounted } from 'vue';
import { onMyServices as isOnMyServices } from '../util.js';
import { api, streaming, loadStreaming, saveStreaming } from '../api.js';
import SuggestionCard from './SuggestionCard.vue';
import AddDialog from './AddDialog.vue';
import DetailModal from './DetailModal.vue';
import Popular from './Popular.vue';
import TvSuggestions from './TvSuggestions.vue';
import { tv } from '../tv.js';
import { useBackClose } from '../backClose.js';
import { RefreshCw, TriangleAlert, MonitorPlay, Sparkles, Flame, SlidersHorizontal, Eye } from 'lucide-vue-next';

const props = defineProps({ type: { type: String, required: true } });
const isTv = computed(() => props.type === 'tv');
const target = computed(() => (isTv.value ? 'Sonarr' : 'Radarr'));

const data = ref(null);
const loading = ref(false);
const error = ref('');
const genre = ref('');
const minRating = ref(0);
const sort = ref('rating'); // par note décroissante (Pertinence reste au choix)
const query = ref('');
const showProfile = ref(false);
const adding = ref(null);
const detail = ref(null); // fiche ouverte : { tmdbId, because }
const refreshKey = ref(0);
const toast = ref('');
const popularRef = ref(null);

// « Pour vous » (suggestions personnalisées) ou « Populaires en France »
const MODE_KEY = 'mm-suggest-mode';
const mode = ref(readMode());
function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'popular' ? 'popular' : 'foryou';
  } catch {
    return 'foryou';
  }
}
function setMode(m) {
  mode.value = m;
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {}
  if (m === 'foryou' && !data.value && !loading.value) load();
}
const popular = computed(() => mode.value === 'popular');

async function load(refresh = false) {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.suggestions(props.type, refresh);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => {
  if (!popular.value) load();
  loadStreaming().catch(() => {});
});

// ─── Mes abonnements streaming ───
const mine = computed(() => new Set(streaming.selected));
const onMyServices = (i) => isOnMyServices(i, mine.value);
const hiddenByStreaming = computed(() => {
  if (streaming.filter === 'all') return 0;
  const all = data.value?.items || [];
  return all.filter((i) => (streaming.filter === 'off' ? onMyServices(i) : !onMyServices(i))).length;
});
function setFilter(f) {
  streaming.filter = f;
  saveStreaming({ filter: f }).catch(() => {});
}
const goStreaming = () => (location.hash = '#streaming');

const genres = computed(() => {
  const count = {};
  for (const i of data.value?.items || []) for (const g of i.genres) count[g] = (count[g] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([g]) => g);
});

const items = computed(() => {
  let list = data.value?.items || [];
  if (genre.value) list = list.filter((i) => i.genres.includes(genre.value));
  if (minRating.value) list = list.filter((i) => (i.rating || 0) >= minRating.value);
  if (streaming.filter === 'off') list = list.filter((i) => !onMyServices(i));
  else if (streaming.filter === 'on') list = list.filter(onMyServices);
  if (query.value) {
    const q = query.value.toLowerCase();
    list = list.filter((i) => `${i.title} ${i.originalTitle} ${i.because.join(' ')}`.toLowerCase().includes(q));
  }
  const by = { score: (i) => i.score, rating: (i) => i.rating || 0, year: (i) => i.year || 0 }[sort.value];
  return [...list].sort((a, b) => by(b) - by(a));
});

// mode TV : toutes les suggestions, par pertinence (les rangées font le tri)
const tvItems = computed(() => {
  let list = data.value?.items || [];
  if (genre.value) list = list.filter((i) => i.genres.includes(genre.value));
  if (minRating.value) list = list.filter((i) => (i.rating || 0) >= minRating.value);
  if (streaming.filter === 'off') list = list.filter((i) => !onMyServices(i));
  else if (streaming.filter === 'on') list = list.filter(onMyServices);
  return [...list].sort((a, b) => b.score - a.score);
});
// fenêtre « Options » du mode TV (filtres repliés)
const tvOpts = ref(false);
useBackClose(() => (tvOpts.value = false), () => tvOpts.value);
const tvFilters = computed(() => [genre.value, minRating.value ? `≥ ${minRating.value}` : '', streaming.filter === 'on' ? 'Sur mes services' : streaming.filter === 'off' ? 'Pas sur mes services' : ''].filter(Boolean).join(' · '));

function remove(item) {
  data.value.items = data.value.items.filter((i) => i.tmdbId !== item.tmdbId);
}

async function dismiss(item) {
  remove(item);
  try {
    await api.dismiss(props.type, item.tmdbId);
  } catch (e) {
    flash(`Erreur : ${e.message}`);
  }
}

function onAdded(item, result) {
  // la fenêtre reste ouverte pour proposer « Ouvrir dans Sonarr / Radarr »
  remove(item);
  popularRef.value?.markOwned(item.tmdbId, `Dans ${target.value}`);
  refreshKey.value++; // met à jour la fiche ouverte (« Ouvrir dans … »)
}

async function resetDismissed() {
  await api.resetDismissed(props.type);
  load(true);
}

let timer;
function flash(msg) {
  toast.value = msg;
  clearTimeout(timer);
  timer = setTimeout(() => (toast.value = ''), 4000);
}

const since = computed(() =>
  data.value ? new Date(data.value.generatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '',
);
</script>

<template>
  <section>
    <template v-if="tv.on && !popular">
      <div v-if="loading && !data" class="spinner"></div>
      <p v-else-if="error" class="error"><TriangleAlert /> {{ error }} — un administrateur peut vérifier l'onglet Réglages.</p>
      <TvSuggestions v-else :items="tvItems" :type="type" :mine="mine" :loading="loading" @open="(i) => (detail = { tmdbId: i.tmdbId, because: i.because })" @add="(i) => (adding = i)">
        <div class="seg mode tvmode">
          <button class="active" @click="setMode('foryou')"><Sparkles />Pour vous</button>
          <button @click="setMode('popular')"><Flame />Populaires</button>
        </div>
        <button class="opts-btn" @click="tvOpts = true"><SlidersHorizontal />Options<span v-if="tvFilters" class="on-dot"></span></button>
      </TvSuggestions>
      <p v-if="data && !loading && !tvItems.length" class="muted tv-empty">Aucune suggestion avec ces filtres ({{ tvFilters }}) : changez-les dans Options.</p>
      <div v-if="tvOpts" class="backdrop" @click.self="tvOpts = false">
        <div class="opts" role="dialog" aria-modal="true" aria-label="Options">
          <h2>Options</h2>
          <div class="svcbar">
            <span class="muted lbl"><MonitorPlay />Mes services</span>
            <div class="seg">
              <button :class="{ active: streaming.filter === 'all' }" @click="setFilter('all')">Tout</button>
              <button :class="{ active: streaming.filter === 'off' }" @click="setFilter('off')">Pas sur mes services</button>
              <button :class="{ active: streaming.filter === 'on' }" @click="setFilter('on')">Sur mes services</button>
            </div>
          </div>
          <div class="opt-line">
            <label>Genre
              <select v-model="genre">
                <option value="">Tous les genres</option>
                <option v-for="g in genres" :key="g" :value="g">{{ g }}</option>
              </select>
            </label>
            <label>Note minimale
              <select v-model.number="minRating">
                <option :value="0">Toutes les notes</option>
                <option :value="6">≥ 6</option>
                <option :value="7">≥ 7</option>
                <option :value="8">≥ 8</option>
              </select>
            </label>
          </div>
          <p v-if="data" class="muted small">Calculé le {{ since }} à partir de {{ data.stats.history }} {{ isTv ? 'séries vues' : 'films vus' }}.</p>
          <div class="opts-acts">
            <button :disabled="loading" @click="(tvOpts = false), load(true)"><RefreshCw />Actualiser</button>
            <button @click="(tvOpts = false), resetDismissed()"><Eye />Réafficher les écartés</button>
            <button class="primary" data-tv-focus @click="tvOpts = false">Fermer</button>
          </div>
        </div>
      </div>
    </template>
    <template v-else-if="tv.on">
      <Popular ref="popularRef" tv :type="type" :target="target" :mine="mine" :filter="streaming.filter" @open="(i) => (detail = { tmdbId: i.tmdbId, because: [] })" @add="(i) => (adding = i)">
        <template #corner>
          <div class="seg mode tvmode">
            <button @click="setMode('foryou')"><Sparkles />Pour vous</button>
            <button class="active" @click="setMode('popular')"><Flame />Populaires</button>
          </div>
        </template>
        <template #options>
          <div class="svcbar">
            <span class="muted lbl"><MonitorPlay />Mes services</span>
            <div class="seg">
              <button :class="{ active: streaming.filter === 'all' }" @click="setFilter('all')">Tout</button>
              <button :class="{ active: streaming.filter === 'off' }" @click="setFilter('off')">Pas sur mes services</button>
              <button :class="{ active: streaming.filter === 'on' }" @click="setFilter('on')">Sur mes services</button>
            </div>
          </div>
        </template>
      </Popular>
    </template>
    <template v-else>
    <div class="modebar">
      <div class="seg mode">
        <button :class="{ active: !popular }" @click="setMode('foryou')"><Sparkles />Pour vous</button>
        <button :class="{ active: popular }" @click="setMode('popular')"><Flame />Populaires<span class="long">&nbsp;en France</span></button>
      </div>
    </div>
    <div class="toolbar">
      <h1>{{ popular ? (isTv ? 'Séries populaires en France' : 'Films populaires en France') : isTv ? 'Séries à découvrir' : 'Films à découvrir' }}</h1>
      <div v-if="!popular" class="filters">
        <input v-model="query" type="search" placeholder="Rechercher…" />
        <select v-model="genre">
          <option value="">Tous les genres</option>
          <option v-for="g in genres" :key="g" :value="g">{{ g }}</option>
        </select>
        <select v-model.number="minRating">
          <option :value="0">Toutes les notes</option>
          <option :value="6">≥ 6</option>
          <option :value="7">≥ 7</option>
          <option :value="8">≥ 8</option>
        </select>
        <select v-model="sort">
          <option value="score">Pertinence</option>
          <option value="rating">Note</option>
          <option value="year">Plus récents</option>
        </select>
        <button :disabled="loading" @click="load(true)" title="Recalculer à partir de vos dernières données"><RefreshCw />Actualiser</button>
      </div>
    </div>

    <div class="svcbar">
      <span class="muted lbl"><MonitorPlay />Mes services</span>
      <div class="seg">
        <button :class="{ active: streaming.filter === 'all' }" @click="setFilter('all')">Tout</button>
        <button :class="{ active: streaming.filter === 'off' }" title="Masquer ce que vous pouvez déjà regarder sur vos abonnements" @click="setFilter('off')"><span class="long">Pas sur mes services</span><span class="short">Non dispo</span></button>
        <button :class="{ active: streaming.filter === 'on' }" @click="setFilter('on')"><span class="long">Sur mes services</span><span class="short">Dispo</span></button>
      </div>
      <a href="#streaming" class="small" @click.prevent="goStreaming">{{ streaming.configured ? `${streaming.selected.length} service${streaming.selected.length > 1 ? 's' : ''} · modifier` : 'Indiquer mes abonnements' }}</a>
      <span v-if="hiddenByStreaming && !popular" class="muted small">· {{ hiddenByStreaming }} masqué{{ hiddenByStreaming > 1 ? 's' : '' }} {{ streaming.filter === 'off' ? '(déjà sur vos services)' : '(pas sur vos services)' }}</span>
    </div>
    <template v-if="!popular">
    <div v-if="data" class="meta muted">
      Calculé le {{ since }} · {{ data.stats.history }} {{ isTv ? 'séries vues' : 'films vus' }} ·
      {{ data.stats.owned }} titres exclus (déjà possédés, vus ou écartés) ·
      <a href="#" @click.prevent="showProfile = !showProfile">{{ showProfile ? 'Masquer' : 'Voir' }} votre profil ({{ data.profile.length }})</a> ·
      <a href="#" @click.prevent="resetDismissed">Réafficher les titres écartés</a>
    </div>
    <div v-if="data?.warnings?.length" class="warnings">
      <div v-for="w in data.warnings" :key="w"><TriangleAlert /> {{ w }}</div>
    </div>
    <div v-if="showProfile && data" class="profile">
      <p class="muted">Les suggestions sont calculées à partir de ces titres (le poids reflète ce que vous avez regardé, vos favoris Jellyfin et vos favoris ♥ d'ici) :</p>
      <span v-for="p in data.profile" :key="p.tmdbId" class="chip" :title="p.origins.join(', ')">{{ p.title }} · {{ p.weight }}</span>
    </div>

    <div v-if="loading && !data" class="spinner"></div>
    <p v-else-if="error" class="error"><TriangleAlert /> {{ error }} — un administrateur peut vérifier l'onglet Réglages.</p>
    <p v-else-if="data && !items.length" class="muted">Aucune suggestion avec ces filtres.</p>

    <div class="grid" :class="{ dim: loading }">
      <SuggestionCard
        v-for="item in items"
        :key="item.tmdbId"
        :item="item"
        :target="target"
        :mine="mine"
        @add="adding = item"
        @dismiss="dismiss(item)"
        @open="detail = { tmdbId: item.tmdbId, because: item.because }"
      />
    </div>
    </template>

    <Popular v-else ref="popularRef" :type="type" :target="target" :mine="mine" :filter="streaming.filter" @open="(i) => (detail = { tmdbId: i.tmdbId, because: [] })" @add="(i) => (adding = i)" />
    </template>

    <DetailModal
      v-if="detail"
      :type="type"
      :tmdb-id="detail.tmdbId"
      :because="detail.because"
      :target="target"
      :refresh-key="refreshKey"
      @close="detail = null"
      @add="(i) => (adding = i)"
      @dismiss="dismiss"
    />
    <AddDialog v-if="adding" :type="type" :item="adding" :target="target" @close="adding = null" @added="(r) => onAdded(adding, r)" />
    <Transition name="fade"><div v-if="toast" class="toast"><TriangleAlert v-if="toast.startsWith('⚠')" />{{ toast.replace(/^⚠ /, '') }}</div></Transition>
  </section>
</template>

<style scoped>
.modebar { margin: 18px 0 0; }
.tvmode { position: absolute; top: 18px; right: 10px; z-index: 2; }
.opts-btn { position: absolute; top: 66px; right: 10px; z-index: 2; display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; }
.opts-btn .lucide { margin: 0; width: 16px; height: 16px; }
.on-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }
.tv-empty { margin-top: 20px; }
.backdrop { position: fixed; inset: 0; z-index: 40; background: #000b; display: flex; justify-content: center; align-items: center; padding: 16px; }
.opts { width: min(680px, 100%); background: var(--panel); border-radius: 16px; padding: 22px 24px; display: flex; flex-direction: column; gap: 16px; }
.opts h2 { margin: 0; font-size: 20px; }
.opt-line { display: flex; gap: 16px; flex-wrap: wrap; }
.opt-line label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--muted); }
.opts-acts { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
.opts-acts button { display: inline-flex; align-items: center; gap: 6px; }
.opts-acts .lucide { margin: 0; width: 16px; height: 16px; }
.mode button { display: inline-flex; align-items: center; font-weight: 600; padding: 6px 14px; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 14px 0 8px; }
h1 { font-size: 22px; margin: 0; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; }
.filters input { width: 170px; }
.meta { font-size: 13px; margin-bottom: 10px; }
.svcbar { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; margin: 4px 0 10px; }
.svcbar .lbl { display: inline-flex; align-items: center; font-size: 13px; }
.svcbar .lbl .lucide { margin-right: 6px; }
.small { font-size: 13px; }
.short { display: none; }
@media (max-width: 560px) { .long { display: none; } .short { display: inline; } .svcbar .seg { width: 100%; } .svcbar .seg button { flex: 1; padding: 6px 4px; font-size: 12.5px; } }
.warnings { background: #3a2a10; color: #ffd38a; border-radius: 8px; padding: 8px 12px; font-size: 13px; margin-bottom: 12px; }
.profile { background: var(--panel); border-radius: var(--radius); padding: 12px 14px; margin-bottom: 14px; }
.profile p { margin: 0 0 8px; font-size: 13px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; transition: opacity .2s; }
.grid.dim { opacity: .5; }
.toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--panel-2); padding: 10px 18px; border-radius: 99px; box-shadow: 0 6px 24px #0008; z-index: 50; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 520px) {
  .mode { width: 100%; }
  .mode button { flex: 1; justify-content: center; padding: 7px 6px; }
  h1 { font-size: 19px; }
  .grid { grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .filters input { width: 100%; }
}
</style>
