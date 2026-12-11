<script setup>
import { ref, computed, onMounted } from 'vue';
import { api, session, streaming, loadStreaming, favorites, toggleFavorite, notify, openPerson, toggleFollow, isFollowing } from '../api.js';
import { streamingUrl, onStreamingClick } from '../util.js';
import AddDialog from './AddDialog.vue';
import DetailModal from './DetailModal.vue';
import { Heart, Play, ExternalLink, Star, TriangleAlert, Sparkles, Check, CalendarClock, Eye, Search, Users, UserRound } from 'lucide-vue-next';
import JellyfinIcon from './JellyfinIcon.vue';

// Page « Mes favoris » : titres mis de côté, avec le meilleur moyen de les regarder
const data = ref(null);
const loading = ref(false);
const error = ref('');
const kind = ref('all'); // all | tv | movie
const filter = ref(''); // '' | mine | jellyfin | arr | todo | seen
const sort = ref('added');
const adding = ref(null);
const detail = ref(null);
const refreshKey = ref(0);
const badThumb = ref(new Set());

// personnes suivies : nouveaux projets et prochaines sorties
const people = ref(null);
async function loadPeople() {
  try {
    people.value = (await api.followedPeople()).people;
  } catch {
    people.value = [];
  }
}
const ppl = computed(() => (people.value || []).map((p) => ({ ...p, on: isFollowing(p.id) })));
const nbPeople = computed(() => ppl.value.filter((p) => p.on).length);
const year = (d) => (d ? d.slice(0, 4) : '');

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.favorites();
    // la page est ouverte : les alertes sont vues
    if (data.value.alerts) api.favoritePrefs({ seen: true }).catch(() => {});
    favorites.alerts = 0;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => {
  load();
  loadPeople();
  loadStreaming().catch(() => {});
});

const mine = computed(() => new Set(streaming.selected));
const target = (i) => (i.type === 'tv' ? 'Sonarr' : 'Radarr');
const onMine = (i) => (i.watch?.stream || []).filter((p) => mine.value.has(p.key));
const isTodo = (i) => !onMine(i).length && !i.jellyfin && !i.arr;
const soon = (i) => i.date && i.date > new Date().toISOString().slice(0, 10);

// les favoris retirés pendant la visite restent affichés (cœur vide) pour pouvoir les remettre
const live = computed(() => (data.value?.items || []).map((i) => ({ ...i, fav: favorites[i.type].includes(i.tmdbId) })));
const byKind = computed(() => live.value.filter((i) => kind.value === 'all' || i.type === kind.value));
const counts = computed(() => {
  const l = byKind.value;
  return {
    mine: l.filter((i) => onMine(i).length || i.jellyfin).length,
    jellyfin: l.filter((i) => i.jellyfin).length,
    arr: l.filter((i) => i.arr).length,
    todo: l.filter(isTodo).length,
    seen: l.filter((i) => i.seen).length,
  };
});
const tests = { mine: (i) => onMine(i).length || i.jellyfin, jellyfin: (i) => i.jellyfin, arr: (i) => i.arr, todo: isTodo, seen: (i) => i.seen };
const items = computed(() => {
  let l = byKind.value;
  if (filter.value) l = l.filter(tests[filter.value]);
  const by = {
    added: (a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0),
    date: (a, b) => (b.date || '').localeCompare(a.date || ''),
    title: (a, b) => a.title.localeCompare(b.title, 'fr'),
  }[sort.value];
  return [...l].sort(by);
});
const nbTv = computed(() => live.value.filter((i) => i.type === 'tv' && i.fav).length);
const nbMovie = computed(() => live.value.filter((i) => i.type === 'movie' && i.fav).length);

function arrLabel(i) {
  const a = i.arr;
  if (!a) return '';
  if (i.type === 'tv') return a.episodeCount ? `Dans Sonarr · ${a.episodeFileCount ?? 0}/${a.episodeCount} épisodes` : 'Dans Sonarr';
  return a.hasFile ? 'Dans Radarr · téléchargé' : a.monitored ? 'Dans Radarr · surveillé' : 'Dans Radarr';
}
const frDate = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const frDay = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

async function setAutoRemove(v) {
  try {
    data.value.prefs = await api.favoritePrefs({ autoRemove: v });
    if (v) {
      const n = live.value.filter((i) => i.seen).length;
      await load();
      api.favoritesSummary().then((r) => Object.assign(favorites, { movie: r.ids.movie, tv: r.ids.tv, count: r.count })).catch(() => {});
      if (n) notify(`${n} titre${n > 1 ? 's' : ''} déjà vu${n > 1 ? 's' : ''} retiré${n > 1 ? 's' : ''}`);
    }
  } catch (e) {
    notify(`Erreur : ${e.message}`);
  }
}

function onAdded() {
  refreshKey.value++;
  setTimeout(load, 800); // Sonarr / Radarr a besoin d'un instant pour enregistrer le titre
}
// « Pas intéressé » depuis la fiche : le titre n'est plus proposé dans les suggestions
function dismiss(item) {
  if (detail.value) api.dismiss(detail.value.type, item.tmdbId).catch(() => {});
}
</script>

<template>
  <section>
    <div class="head">
      <h1><Heart class="fill heart" />Mes favoris</h1>
      <span v-if="data" class="muted">{{ nbTv + nbMovie }} titre{{ nbTv + nbMovie > 1 ? 's' : '' }} · {{ nbTv }} série{{ nbTv > 1 ? 's' : '' }}, {{ nbMovie }} film{{ nbMovie > 1 ? 's' : '' }}</span>
    </div>

    <div v-if="ppl.length" class="people">
      <h2><Users />Personnes suivies <span class="muted">{{ nbPeople }}</span></h2>
      <div class="pscroll">
        <div v-for="p in ppl" :key="p.id" class="pcard" :class="{ gone: !p.on }">
          <div class="ptop" tabindex="0" @click="openPerson(p.id)">
            <img v-if="p.photo" :src="p.photo" alt="" class="pph" loading="lazy" />
            <div v-else class="pph"><UserRound /></div>
            <div class="pmeta"><b>{{ p.name }}</b><span class="muted">{{ p.dept }}</span></div>
          </div>
          <ul class="pworks">
            <li v-for="w in p.news.slice(0, 2)" :key="'n' + w.type + w.tmdbId" tabindex="0" @click="detail = { type: w.type, tmdbId: w.tmdbId }"><span class="pill new"><Sparkles />Nouveau</span>{{ w.title }}<span v-if="w.date" class="muted"> · {{ year(w.date) }}</span></li>
            <template v-for="w in p.upcoming.slice(0, 2)" :key="'u' + w.type + w.tmdbId">
              <li v-if="!p.news.some((n) => n.tmdbId === w.tmdbId)" tabindex="0" @click="detail = { type: w.type, tmdbId: w.tmdbId }"><span class="pill soon"><CalendarClock />{{ frDate(w.date) }} {{ year(w.date) }}</span>{{ w.title }}</li>
            </template>
            <li v-if="!p.news.length && !p.upcoming.length" class="muted nothing">Rien d'annoncé pour l'instant</li>
          </ul>
          <div class="pacts">
            <button class="ghost" @click="openPerson(p.id)">Filmographie</button>
            <button class="ghost" @click="toggleFollow(p.id, p.name)">{{ p.on ? 'Ne plus suivre' : 'Suivre à nouveau' }}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="bar">
      <div class="seg">
        <button :class="{ active: kind === 'all' }" @click="kind = 'all'">Tous</button>
        <button :class="{ active: kind === 'tv' }" @click="kind = 'tv'">Séries</button>
        <button :class="{ active: kind === 'movie' }" @click="kind = 'movie'">Films</button>
      </div>
      <div class="chips">
        <button v-for="[k, l] in [['mine', 'Sur mes services'], ['jellyfin', 'Dans Jellyfin'], ['arr', 'Dans Sonarr / Radarr'], ['todo', 'À télécharger'], ['seen', 'Vus']]" :key="k" class="chipbtn" :class="{ active: filter === k }" @click="filter = filter === k ? '' : k">
          {{ l }} <span class="n">{{ counts[k] }}</span>
        </button>
      </div>
      <select v-model="sort" aria-label="Trier">
        <option value="added">Ajout récent</option>
        <option value="rating">Note</option>
        <option value="date">Sortie</option>
        <option value="title">Titre</option>
      </select>
    </div>
    <label v-if="data" class="auto">
      <button class="toggle" :class="{ on: data.prefs.autoRemove }" role="switch" :aria-checked="data.prefs.autoRemove" @click="setAutoRemove(!data.prefs.autoRemove)"></button>
      <span>Retirer automatiquement les titres vus dans Jellyfin</span>
    </label>
    <p v-if="!streaming.configured && data?.items.length" class="hint muted"><a href="#streaming">Indiquez vos abonnements</a> pour savoir lesquels de vos favoris vous pouvez regarder tout de suite.</p>

    <div v-if="loading && !data" class="spinner"></div>
    <p v-else-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-else-if="data && !data.items.length && !ppl.length" class="empty">
      <Heart class="big" />
      <p><b>Aucun favori pour l'instant.</b></p>
      <p class="muted">Touchez le cœur sur une affiche (Pour vous, Populaires ou fiche d'un titre) pour le mettre de côté ici, sans l'ajouter à Sonarr ou Radarr. Vous pouvez aussi suivre un acteur ou un réalisateur depuis sa page.</p>
    </div>
    <p v-else-if="data && data.items.length && !items.length" class="muted">Aucun favori avec ces filtres.</p>

    <ul class="list" :class="{ dim: loading }">
      <li v-for="i in items" :key="`${i.type}-${i.tmdbId}`" :class="{ gone: !i.fav }">
        <img v-if="i.poster && !badThumb.has(i.tmdbId)" :src="i.poster" alt="" class="thumb" loading="lazy" @error="badThumb = new Set([...badThumb, i.tmdbId])" @click="detail = { type: i.type, tmdbId: i.tmdbId }" />
        <div v-else class="thumb" @click="detail = { type: i.type, tmdbId: i.tmdbId }"></div>
        <div class="meta">
          <div class="t" tabindex="0" @click="detail = { type: i.type, tmdbId: i.tmdbId }"><b>{{ i.title }}</b> <span class="muted">{{ i.type === 'tv' ? 'Série' : 'Film' }}<template v-if="i.year"> · {{ i.year }}</template><template v-if="i.genres?.length"> · {{ i.genres.slice(0, 2).join(', ') }}</template><template v-if="i.rating"> · <Star class="fill star" /> {{ i.rating }}</template></span></div>
          <div class="sub muted">Ajouté le {{ frDate(i.addedAt) }}</div>
          <div class="pills">
            <span v-for="n in i.news" :key="n.key" class="pill new"><Sparkles />Nouveau sur {{ n.name }} depuis le {{ frDate(n.since) }}</span>
            <template v-for="p in onMine(i)" :key="p.key"><span v-if="!i.news.some((n) => n.key === p.key)" class="pill have"><img v-if="p.logo" :src="p.logo" alt="" />{{ p.free ? 'Gratuit sur' : 'Sur' }} {{ p.name }}</span></template>
            <span v-if="!onMine(i).length && i.watch?.stream?.length" class="pill">Sur {{ i.watch.stream[0].name }} (non abonné)</span>
            <span v-else-if="!onMine(i).length && i.watch?.rent" class="pill">Location / achat seulement</span>
            <span v-if="soon(i)" class="pill soon"><CalendarClock />Sortie le {{ frDay(i.date) }}</span>
            <span v-if="i.jellyfin" class="pill ok"><JellyfinIcon />Dans Jellyfin</span>
            <span v-if="i.arr && !i.jellyfin" class="pill" :class="i.arr.hasFile || (i.arr.episodeCount && i.arr.episodeFileCount >= i.arr.episodeCount) ? 'ok' : 'dl'">{{ arrLabel(i) }}</span>
            <span v-if="i.seen" class="pill"><Eye />Vu</span>
          </div>
        </div>
        <div class="acts">
          <a v-if="onMine(i).length" class="button primary" :href="streamingUrl(onMine(i)[0].name, i.title, i.watch.link)" target="_blank" rel="noopener noreferrer" @click="onStreamingClick(i.title, onMine(i)[0].name, notify)"><Play />Regarder<span class="long">&nbsp;sur {{ onMine(i)[0].name }}</span></a>
          <a v-if="i.jellyfin?.link" class="button" :class="{ primary: !onMine(i).length }" :href="i.jellyfin.link" target="_blank" rel="noopener"><Play v-if="!onMine(i).length" />{{ onMine(i).length ? 'Jellyfin' : 'Regarder dans Jellyfin' }}</a>
          <a v-if="i.arr?.link && !i.jellyfin" class="button ghost" :href="i.arr.link" target="_blank" rel="noopener"><ExternalLink />{{ target(i) }}</a>
          <template v-else-if="!i.arr && !i.jellyfin && session.permissions.canAdd">
            <button :class="onMine(i).length || i.jellyfin ? 'ghost' : 'primary'" @click="adding = i">+ {{ target(i) }}</button>
          </template>
          <button class="icon-only ghost unfav" :class="{ on: i.fav }" :title="i.fav ? 'Retirer de vos favoris' : 'Remettre dans vos favoris'" @click="toggleFavorite(i.type, i.tmdbId)"><Heart :class="{ fill: i.fav }" /></button>
        </div>
      </li>
    </ul>

    <DetailModal v-if="detail" :type="detail.type" :tmdb-id="detail.tmdbId" :target="detail.type === 'tv' ? 'Sonarr' : 'Radarr'" :refresh-key="refreshKey" @close="detail = null" @add="(it) => (adding = { ...it, type: detail.type })" @dismiss="dismiss" />
    <AddDialog v-if="adding" :type="adding.type" :item="adding" :target="target(adding)" @close="adding = null" @added="onAdded" />
  </section>
</template>

<style scoped>
.head { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin: 20px 0 10px; }
h1 { font-size: 22px; margin: 0; display: flex; align-items: center; gap: 10px; }
.heart { color: #ff5c8a; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; flex: 1; }
.chipbtn .n { opacity: .7; margin-left: 2px; font-variant-numeric: tabular-nums; }
.auto { display: inline-flex; align-items: center; gap: 10px; font-size: 13.5px; margin: 4px 0 12px; cursor: pointer; }
.people { margin: 4px 0 18px; }
.people h2 { font-size: 15px; margin: 0 0 8px; display: flex; align-items: center; gap: 8px; }
.people h2 .lucide { width: 17px; height: 17px; color: var(--accent); }
.pscroll { display: flex; gap: 10px; overflow-x: auto; scrollbar-width: thin; padding-bottom: 4px; }
.pcard { flex: none; width: 270px; background: var(--panel); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 8px; transition: opacity .2s; }
.pcard.gone { opacity: .45; }
.ptop { display: flex; align-items: center; gap: 10px; cursor: pointer; }
.ptop:hover b { color: var(--accent); }
.pph { width: 46px; height: 46px; border-radius: 50%; object-fit: cover; background: var(--panel-2); flex: none; display: grid; place-items: center; color: var(--muted); }
.pmeta { display: flex; flex-direction: column; min-width: 0; }
.pmeta .muted { font-size: 12.5px; }
.pworks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; font-size: 13px; flex: 1; }
.pworks li { cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pworks li:hover { color: var(--accent); }
.pworks li.nothing { cursor: default; font-size: 12.5px; }
.pworks .pill { margin-right: 6px; vertical-align: 1px; }
.pacts { display: flex; gap: 4px; }
.pacts button { font-size: 12.5px; padding: 5px 8px; }
.hint { font-size: 13px; margin: 0 0 12px; }
.empty { text-align: center; padding: 50px 20px; max-width: 460px; margin: 0 auto; }
.empty .big { width: 46px; height: 46px; color: #ff5c8a; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; transition: opacity .2s; }
.list.dim { opacity: .6; }
.list li { display: flex; align-items: center; gap: 14px; background: var(--panel); border-radius: 12px; padding: 10px; transition: opacity .2s; }
.list li.gone { opacity: .45; }
.thumb { width: 58px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 7px; background: var(--panel-2); flex: none; cursor: pointer; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.t { cursor: pointer; }
.t b { font-size: 15px; }
.t:hover b { color: var(--accent); }
.t .muted { font-size: 13px; }
.star { width: 12px; height: 12px; color: var(--accent); }
.sub { font-size: 12.5px; }
.pills { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 3px; }
.pill { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; padding: 2px 9px; border-radius: 99px; background: var(--panel-2); color: #c9cdd8; }
.pill img { width: 16px; height: 16px; border-radius: 4px; margin-left: -5px; }
.pill .lucide { width: 12px; height: 12px; margin: 0; }
.pill.new { background: #3d1b26; color: #ff5c8a; }
.pill.have { background: #000; color: #fff; border: 1px solid #333949; }
.pill.ok { background: #123d2b; color: var(--ok); }
.pill.dl { background: #1d2547; color: #9db8ff; }
.pill.soon { background: #3a2f10; color: var(--accent); }
.acts { display: flex; align-items: center; gap: 6px; flex: none; }
.button { display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; padding: 7px 12px; background: var(--panel-2); color: var(--text); font-size: 13.5px; font-weight: 600; white-space: nowrap; }
.button.primary { background: var(--accent); color: #1a1300; }
.button.ghost { background: transparent; color: var(--muted); }
.button:hover { filter: brightness(1.15); }
.acts button { white-space: nowrap; }
.unfav.on { color: #ff5c8a; }

@media (max-width: 720px) {
  .bar select { margin-left: auto; }
  .chips { order: 3; flex: 1 1 100%; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; }
  .chipbtn { white-space: nowrap; }
  .list li { flex-wrap: wrap; gap: 10px; padding: 9px; }
  .thumb { width: 48px; }
  .acts { width: 100%; }
  .acts > a, .acts > button:not(.unfav) { flex: 1; }
  .long { display: none; }
}
</style>
