<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { api, streaming, loadStreaming, discoverPreset, openPerson } from '../api.js';
import { availBadge } from '../util.js';
import PosterTile from './PosterTile.vue';
import DetailModal from './DetailModal.vue';
import AddDialog from './AddDialog.vue';
import { SlidersHorizontal, X, UserRound, TriangleAlert, Search, RotateCcw } from 'lucide-vue-next';

// Recherche avancée : titres communs à plusieurs personnes + filtres (genres, années, note, dispo)
const MAX = 4;
const people = ref([]); // [{ id, name, photo }]
const f = reactive({ type: 'all', genres: [], from: '', to: '', rating: 0, sort: 'popularity', mine: false, notOwned: false, notSeen: false });
const genres = ref([]);
const res = ref(null);
const loading = ref(false);
const error = ref('');
const detail = ref(null);
const adding = ref(null);

// pré-remplissage depuis « Combiner avec… » sur la page d'une personne
function takePreset() {
  if (!discoverPreset.people.length) return;
  people.value = discoverPreset.people.slice(0, MAX);
  discoverPreset.people = [];
}
watch(() => discoverPreset.people, takePreset, { deep: true });

onMounted(() => {
  takePreset();
  loadStreaming().catch(() => {});
  api.discoverGenres().then((g) => (genres.value = g)).catch(() => {});
  run();
});

// --- choix des personnes (autocomplétion) ---
const q = ref('');
const sugg = ref([]);
const open = ref(false);
const hl = ref(0);
let qTimer;
watch(q, (v) => {
  clearTimeout(qTimer);
  if (v.trim().length < 2) return (sugg.value = []);
  qTimer = setTimeout(async () => {
    try {
      const r = await api.search(v.trim(), 'person');
      if (q.value === v) {
        sugg.value = (r.people || []).filter((p) => !people.value.some((x) => x.id === p.id));
        hl.value = 0;
        open.value = true;
      }
    } catch {
      sugg.value = [];
    }
  }, 250);
});
function pick(p) {
  if (!p || people.value.length >= MAX) return;
  people.value = [...people.value, { id: p.id, name: p.name, photo: p.photo }];
  q.value = '';
  sugg.value = [];
}
function onKey(e) {
  if (e.key === 'ArrowDown') hl.value = Math.min(hl.value + 1, sugg.value.length - 1);
  else if (e.key === 'ArrowUp') hl.value = Math.max(hl.value - 1, 0);
  else if (e.key === 'Enter') pick(sugg.value[hl.value]);
  else if (e.key === 'Backspace' && !q.value && people.value.length) people.value = people.value.slice(0, -1);
  else if (e.key === 'Escape') open.value = false;
  else return;
  e.preventDefault();
}
const onBlur = () => setTimeout(() => (open.value = false), 150);
const remove = (id) => (people.value = people.value.filter((p) => p.id !== id));

// --- recherche ---
const genreIds = computed(() => genres.value.filter((g) => f.genres.includes(g.name)).flatMap((g) => g.ids));
const toggleGenre = (n) => (f.genres = f.genres.includes(n) ? f.genres.filter((x) => x !== n) : [...f.genres, n]);
const params = computed(() => {
  const p = { type: f.type, sort: f.sort };
  if (people.value.length) p.people = people.value.map((x) => x.id).join(',');
  if (genreIds.value.length) p.genres = genreIds.value.join(',');
  if (f.from) p.from = f.from;
  if (f.to) p.to = f.to;
  if (f.rating) p.rating = f.rating;
  if (f.mine) p.mine = 1;
  if (f.notOwned) p.notOwned = 1;
  if (f.notSeen) p.notSeen = 1;
  return p;
});
let seq = 0;
async function run() {
  const n = ++seq;
  loading.value = true;
  error.value = '';
  try {
    const r = await api.discover(params.value);
    if (n === seq) res.value = r;
  } catch (e) {
    if (n === seq) error.value = e.message;
  } finally {
    if (n === seq) loading.value = false;
  }
}
let runTimer;
watch(params, () => {
  clearTimeout(runTimer);
  runTimer = setTimeout(run, 350);
});
function reset() {
  people.value = [];
  Object.assign(f, { type: 'all', genres: [], from: '', to: '', rating: 0, sort: 'popularity', mine: false, notOwned: false, notSeen: false });
}
const dirty = computed(() => people.value.length || f.type !== 'all' || f.genres.length || f.from || f.to || f.rating || f.mine || f.notOwned || f.notSeen);

// phrase qui résume la recherche
const names = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} et ${l.at(-1)}`);
const summary = computed(() => {
  if (!res.value) return '';
  const n = res.value.count;
  const what = f.type === 'movie' ? `film${n > 1 ? 's' : ''}` : f.type === 'tv' ? `série${n > 1 ? 's' : ''}` : `titre${n > 1 ? 's' : ''}`;
  if (!people.value.length) return `${n} ${what} populaire${n > 1 ? 's' : ''} avec ces filtres`;
  if (!n) return `Aucun ${what.replace(/s$/, '')} en commun pour ${names(people.value.map((p) => p.name))}`;
  return `${n} ${what} ${people.value.length > 1 ? 'en commun' : ''} pour ${names(people.value.map((p) => p.name))}`.replace('  ', ' ');
});
const last = (n) => (n.includes(' ') ? n.split(' ').slice(1).join(' ') : n);
const sub = (i) => {
  if (people.value.length < 2 || !i.roles) return i.year ? String(i.year) : '';
  return people.value.map((p) => i.roles[p.name] && `${last(p.name)} (${i.roles[p.name].toLowerCase()})`).filter(Boolean).join(', ');
};
const mineSet = computed(() => new Set(streaming.selected));
const years = computed(() => {
  const y = new Date().getFullYear() + 2;
  return Array.from({ length: y - 1920 + 1 }, (_, i) => y - i);
});
function onAdded() {
  const it = adding.value;
  const i = res.value?.items.find((x) => x.type === it.type && x.tmdbId === it.tmdbId);
  if (i) i.owned = `Dans ${it.type === 'movie' ? 'Radarr' : 'Sonarr'}`;
}
</script>

<template>
  <section>
    <div class="head">
      <h1><SlidersHorizontal class="hico" />Recherche avancée</h1>
      <button v-if="dirty" class="ghost small" @click="reset"><RotateCcw />Tout effacer</button>
    </div>

    <div class="panel">
      <label class="lbl">Avec</label>
      <div class="picker" @click="$refs.inp?.focus()">
        <span v-for="p in people" :key="p.id" class="pchip">
          <img v-if="p.photo" :src="p.photo" alt="" /><UserRound v-else class="noph" />
          <a href="#" @click.prevent.stop="openPerson(p.id)">{{ p.name }}</a>
          <button class="x" :title="`Retirer ${p.name}`" @click.stop="remove(p.id)"><X /></button>
        </span>
        <span v-if="people.length < 4" class="inpwrap">
          <Search class="sico" />
          <input ref="inp" v-model="q" :placeholder="people.length ? 'Ajouter une personne…' : 'Acteur, réalisateur, scénariste…'" @keydown="onKey" @focus="open = true" @blur="onBlur" />
          <ul v-if="open && sugg.length" class="sugg">
            <li v-for="(s, n) in sugg" :key="s.id" :class="{ hl: n === hl }" @mousedown.prevent="pick(s)" @mouseenter="hl = n">
              <img v-if="s.photo" :src="s.photo" alt="" /><span v-else class="noimg"><UserRound /></span>
              <span class="sm"><b>{{ s.name }}</b><span class="muted">{{ s.dept }}<template v-if="s.knownFor?.length"> · {{ s.knownFor.slice(0, 2).join(', ') }}</template></span></span>
            </li>
          </ul>
        </span>
      </div>
      <p class="hint muted">Jusqu'à 4 personnes : seuls les titres où elles figurent toutes sont gardés, quel que soit leur rôle.</p>

      <div class="row">
        <div class="seg">
          <button :class="{ active: f.type === 'all' }" @click="f.type = 'all'">Tous</button>
          <button :class="{ active: f.type === 'movie' }" @click="f.type = 'movie'">Films</button>
          <button :class="{ active: f.type === 'tv' }" @click="f.type = 'tv'">Séries</button>
        </div>
        <label class="inl">Années
          <select v-model="f.from" aria-label="Depuis"><option value="">—</option><option v-for="y in years" :key="y" :value="y">{{ y }}</option></select>
          à
          <select v-model="f.to" aria-label="Jusqu'à"><option value="">—</option><option v-for="y in years" :key="y" :value="y">{{ y }}</option></select>
        </label>
        <label class="inl">Note min.
          <select v-model.number="f.rating"><option :value="0">Toutes</option><option v-for="r in [5, 6, 6.5, 7, 7.5, 8]" :key="r" :value="r">{{ String(r).replace('.', ',') }}+</option></select>
        </label>
        <label class="inl">Tri
          <select v-model="f.sort"><option value="popularity">Popularité</option><option value="rating">Note</option><option value="date">Plus récents</option></select>
        </label>
      </div>

      <div v-if="genres.length" class="chips">
        <button v-for="g in genres" :key="g.name" class="chipbtn" :class="{ active: f.genres.includes(g.name) }" @click="toggleGenre(g.name)">{{ g.name }}</button>
      </div>

      <div class="row checks">
        <label><input v-model="f.mine" type="checkbox" />Dispo sur mes plateformes</label>
        <label><input v-model="f.notOwned" type="checkbox" />Pas dans ma biblio</label>
        <label><input v-model="f.notSeen" type="checkbox" />Pas encore vus</label>
      </div>
    </div>

    <p v-if="f.mine && !streaming.configured" class="hint muted"><a href="#streaming">Indiquez vos abonnements</a> pour filtrer sur vos plateformes.</p>
    <div class="result-head">
      <b v-if="res">{{ summary }}</b>
      <span v-if="loading" class="spin-sm"></span>
    </div>
    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-else-if="!res && loading" class="spinner"></div>
    <div class="grid" :class="{ dim: loading }">
      <PosterTile v-for="i in res?.items || []" :key="i.key" :item="i" :badge="availBadge(i, mineSet)" :sub="sub(i)" @open="detail = i" @add="adding = i" />
    </div>

    <DetailModal v-if="detail" :type="detail.type" :tmdb-id="detail.tmdbId" :target="detail.type === 'tv' ? 'Sonarr' : 'Radarr'" @close="detail = null" @add="(it) => (adding = { ...it, type: detail.type })" @dismiss="() => {}" />
    <AddDialog v-if="adding" :type="adding.type" :item="adding" :target="adding.type === 'tv' ? 'Sonarr' : 'Radarr'" @close="adding = null" @added="onAdded" />
  </section>
</template>

<style scoped>
.head { display: flex; align-items: center; gap: 14px; margin: 20px 0 10px; }
h1 { font-size: 22px; margin: 0; display: flex; align-items: center; gap: 10px; }
.hico { color: var(--accent); }
.small { font-size: 13px; padding: 5px 10px; display: inline-flex; align-items: center; gap: 6px; }
.small .lucide { width: 14px; height: 14px; margin: 0; }
.panel { background: var(--panel); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.lbl { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
.picker { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; background: var(--bg); border: 1px solid #333949; border-radius: 10px; padding: 6px; min-height: 46px; cursor: text; }
.pchip { display: inline-flex; align-items: center; gap: 7px; background: var(--panel-2); border-radius: 99px; padding: 3px 4px 3px 3px; font-size: 13.5px; }
.pchip img, .pchip .noph { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; }
.pchip .noph { padding: 5px; color: var(--muted); background: var(--bg); }
.pchip a { color: var(--text); font-weight: 600; }
.pchip a:hover { color: var(--accent); }
.x { background: transparent; padding: 3px; border-radius: 50%; color: var(--muted); display: grid; place-items: center; }
.x:hover { background: #33384a; color: var(--text); }
.x .lucide { width: 14px; height: 14px; margin: 0; }
.inpwrap { position: relative; flex: 1; min-width: 200px; display: flex; align-items: center; }
.sico { position: absolute; left: 8px; width: 16px; height: 16px; color: var(--muted); }
.inpwrap input { width: 100%; background: transparent; border: 0; outline: 0; padding: 7px 8px 7px 30px; color: var(--text); font-size: 14px; }
.sugg { position: absolute; top: calc(100% + 8px); left: 0; z-index: 20; width: min(380px, 90vw); list-style: none; margin: 0; padding: 6px; background: var(--panel-2); border: 1px solid #333949; border-radius: 12px; box-shadow: 0 12px 32px #000a; }
.sugg li { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.sugg li.hl { background: #33384a; }
.sugg img, .sugg .noimg { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; flex: none; background: var(--bg); display: grid; place-items: center; color: var(--muted); }
.sm { display: flex; flex-direction: column; min-width: 0; font-size: 13.5px; }
.sm .muted { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hint { font-size: 12.5px; margin: 0; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
.inl { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; color: var(--muted); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.checks label { display: inline-flex; align-items: center; gap: 7px; font-size: 13.5px; cursor: pointer; }
.result-head { display: flex; align-items: center; gap: 10px; margin: 18px 0 10px; min-height: 22px; }
.spin-sm { width: 16px; height: 16px; border: 2px solid #333949; border-top-color: var(--accent); border-radius: 50%; animation: sp .8s linear infinite; }
@keyframes sp { to { transform: rotate(360deg); } }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 16px 14px; padding-bottom: 30px; transition: opacity .2s; }
.grid.dim { opacity: .55; }
.grid :deep(.tile) { width: auto; min-width: 0; }
.grid :deep(.y) { white-space: normal; display: block; line-height: 1.35; }
@media (max-width: 720px) {
  .chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .chipbtn { white-space: nowrap; }
  .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 10px; }
}
</style>
