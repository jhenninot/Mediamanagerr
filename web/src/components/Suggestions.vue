<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import SuggestionCard from './SuggestionCard.vue';
import AddDialog from './AddDialog.vue';
import DetailModal from './DetailModal.vue';
import { RefreshCw, TriangleAlert } from 'lucide-vue-next';

const props = defineProps({ type: { type: String, required: true } });
const isTv = computed(() => props.type === 'tv');
const target = computed(() => (isTv.value ? 'Sonarr' : 'Radarr'));

const data = ref(null);
const loading = ref(false);
const error = ref('');
const genre = ref('');
const minRating = ref(0);
const sort = ref('score');
const query = ref('');
const showProfile = ref(false);
const adding = ref(null);
const detail = ref(null); // fiche ouverte : { tmdbId, because }
const refreshKey = ref(0);
const toast = ref('');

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
onMounted(() => load());

const genres = computed(() => {
  const count = {};
  for (const i of data.value?.items || []) for (const g of i.genres) count[g] = (count[g] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([g]) => g);
});

const items = computed(() => {
  let list = data.value?.items || [];
  if (genre.value) list = list.filter((i) => i.genres.includes(genre.value));
  if (minRating.value) list = list.filter((i) => (i.rating || 0) >= minRating.value);
  if (query.value) {
    const q = query.value.toLowerCase();
    list = list.filter((i) => `${i.title} ${i.originalTitle} ${i.because.join(' ')}`.toLowerCase().includes(q));
  }
  const by = { score: (i) => i.score, rating: (i) => i.rating || 0, year: (i) => i.year || 0 }[sort.value];
  return [...list].sort((a, b) => by(b) - by(a));
});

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
    <div class="toolbar">
      <h1>{{ isTv ? 'Séries à découvrir' : 'Films à découvrir' }}</h1>
      <div class="filters">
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
      <p class="muted">Les suggestions sont calculées à partir de ces titres (le poids reflète ce que vous avez regardé, vos favoris et vos goûts déclarés) :</p>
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
        @add="adding = item"
        @dismiss="dismiss(item)"
        @open="detail = { tmdbId: item.tmdbId, because: item.because }"
      />
    </div>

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
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 20px 0 8px; }
h1 { font-size: 22px; margin: 0; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; }
.filters input { width: 170px; }
.meta { font-size: 13px; margin-bottom: 10px; }
.warnings { background: #3a2a10; color: #ffd38a; border-radius: 8px; padding: 8px 12px; font-size: 13px; margin-bottom: 12px; }
.profile { background: var(--panel); border-radius: var(--radius); padding: 12px 14px; margin-bottom: 14px; }
.profile p { margin: 0 0 8px; font-size: 13px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; transition: opacity .2s; }
.grid.dim { opacity: .5; }
.toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--panel-2); padding: 10px 18px; border-radius: 99px; box-shadow: 0 6px 24px #0008; z-index: 50; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 520px) {
  .grid { grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .filters input { width: 100%; }
}
</style>
