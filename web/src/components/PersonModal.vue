<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, session, notify, streaming, loadStreaming, personView, isFollowing, toggleFollow, openDiscover } from '../api.js';
import { availBadge } from '../util.js';
import PosterTile from './PosterTile.vue';
import DetailModal from './DetailModal.vue';
import AddDialog from './AddDialog.vue';
import { X, TriangleAlert, Heart, ExternalLink, Plus, Users, ChevronDown, ChevronUp } from 'lucide-vue-next';

// Page d'une personne : bio, chiffres et filmographie par métier
const p = ref(null);
const error = ref('');
const dept = ref('');
const kind = ref('all');
const notSeen = ref(false);
const notOwned = ref(false);
const sort = ref('popularity');
const bioOpen = ref(false);
const detail = ref(null);
const adding = ref(null);
const bulk = ref(null); // { type, items, confirm, done }

async function load(id) {
  p.value = null;
  error.value = '';
  bulk.value = null;
  try {
    const r = await api.person(id);
    if (personView.id !== id) return;
    p.value = r;
    dept.value = r.depts[0]?.key || '';
  } catch (e) {
    error.value = e.message;
  }
}
watch(
  () => personView.id,
  (id) => id && load(id),
  { immediate: true },
);
onMounted(() => {
  loadStreaming().catch(() => {});
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
});
onUnmounted(() => {
  document.removeEventListener('keydown', onKey);
  document.body.style.overflow = '';
});
function onKey(e) {
  if (e.key === 'Escape' && !detail.value && !adding.value) close();
}
const close = () => (personView.id = null);
useBackClose(close);

const mine = computed(() => new Set(streaming.selected));
const current = computed(() => p.value?.depts.find((d) => d.key === dept.value) || p.value?.depts[0]);
const items = computed(() => {
  let list = current.value?.items || [];
  if (kind.value !== 'all') list = list.filter((i) => i.type === kind.value);
  if (notSeen.value) list = list.filter((i) => !i.seen);
  if (notOwned.value) list = list.filter((i) => !i.owned);
  const sorters = {
    popularity: (a, b) => b.popularity - a.popularity,
    rating: (a, b) => (b.votes >= 50 ? b.rating || 0 : 0) - (a.votes >= 50 ? a.rating || 0 : 0),
    date: (a, b) => (b.date || '9999').localeCompare(a.date || '9999'),
  };
  return [...list].sort(sorters[sort.value]);
});
const counts = computed(() => {
  const l = current.value?.items || [];
  return { movie: l.filter((i) => i.type === 'movie').length, tv: l.filter((i) => i.type === 'tv').length };
});
const sub = (i) => [i.year, i.role || (i.episodes ? `${i.episodes} épisodes` : '')].filter(Boolean).join(' · ');

const age = computed(() => {
  if (!p.value?.birthday) return null;
  const end = p.value.deathday ? new Date(p.value.deathday) : new Date();
  const b = new Date(p.value.birthday);
  let a = end.getFullYear() - b.getFullYear();
  if (end < new Date(end.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
});
const born = computed(() => {
  const x = p.value;
  if (!x?.birthday) return '';
  const y = x.birthday.slice(0, 4);
  return `${x.gender === 1 ? 'née' : 'né'} en ${y}${x.place ? ` à ${x.place.split(',')[0]}` : ''}${x.deathday ? ` · mort en ${x.deathday.slice(0, 4)}` : age.value ? ` · ${age.value} ans` : ''}`;
});

// Ajout en lot des titres manquants (Radarr / Sonarr, réglages par défaut)
const missing = (type) => (current.value?.items || []).filter((i) => i.type === type && !i.owned);
function startBulk(type) {
  bulk.value = { type, items: missing(type), confirm: true, done: 0, running: false };
}
async function runBulk() {
  const b = bulk.value;
  b.confirm = false;
  b.running = true;
  let ok = 0;
  for (const i of b.items) {
    try {
      await api.add(i.type, i.tmdbId, {});
      i.owned = `Dans ${i.type === 'movie' ? 'Radarr' : 'Sonarr'}`;
      ok++;
    } catch (e) {
      console.warn(e.message);
    }
    b.done++;
  }
  b.running = false;
  notify(`${ok} titre${ok > 1 ? 's' : ''} ajouté${ok > 1 ? 's' : ''} à ${b.type === 'movie' ? 'Radarr' : 'Sonarr'}`);
  bulk.value = null;
}
function onAdded() {
  const it = adding.value;
  for (const d of p.value?.depts || []) for (const i of d.items) if (i.type === it.type && i.tmdbId === it.tmdbId) i.owned = `Dans ${it.type === 'movie' ? 'Radarr' : 'Sonarr'}`;
}
</script>

<template>
  <Teleport to="body">
    <div class="pbackdrop" @click.self="close">
      <div class="pmodal" role="dialog" aria-modal="true" :aria-label="p?.name || 'Personne'">
        <button class="icon-only ghost closer" title="Fermer" @click="close"><X /></button>
        <p v-if="error" class="error pad"><TriangleAlert /> {{ error }}</p>
        <div v-else-if="!p" class="spinner"></div>
        <template v-else>
          <div class="hero">
            <img v-if="p.photo" :src="p.photo" :alt="p.name" class="photo" />
            <div v-else class="photo none">{{ p.name.split(' ').map((w) => w[0]).slice(0, 2).join('') }}</div>
            <div class="hinfo">
              <h2>{{ p.name }}</h2>
              <div class="muted">{{ p.dept }}<template v-if="born"> · {{ born }}</template></div>
              <div class="stats">
                <div v-if="p.stats.main"><b>{{ p.stats.main.count }}</b><span>{{ p.stats.main.key === 'Acting' ? 'rôles' : `titres (${p.stats.main.label.toLowerCase()})` }}</span></div>
                <div><b>{{ p.stats.owned }}</b><span>dans ma bibliothèque</span></div>
                <div><b>{{ p.stats.seen }}</b><span>vus sur Jellyfin</span></div>
                <div v-if="p.stats.rating"><b>★ {{ p.stats.rating }}</b><span>note moyenne</span></div>
              </div>
              <p v-if="p.bio" class="bio" :class="{ open: bioOpen }">{{ p.bio }}</p>
              <button v-if="p.bio && p.bio.length > 200" class="ghost more" @click="bioOpen = !bioOpen"><component :is="bioOpen ? ChevronUp : ChevronDown" />{{ bioOpen ? 'Moins' : 'Lire la suite' }}</button>
              <div class="acts">
                <button :class="isFollowing(p.id) ? 'following' : 'primary'" @click="toggleFollow(p.id, p.name)"><Heart :class="{ fill: isFollowing(p.id) }" /><template v-if="isFollowing(p.id)">Suivi</template><template v-else>Suivre<span class="long">&nbsp;{{ p.name.split(' ')[0] }}</span></template></button>
                <button title="Chercher les titres communs avec d'autres personnes" @click="openDiscover([{ id: p.id, name: p.name, photo: p.photo }])"><Users />Combiner<span class="long">&nbsp;avec…</span></button>
                <a class="btn ghost" :href="p.url" target="_blank" rel="noopener">TMDB <ExternalLink /></a>
              </div>
            </div>
          </div>

          <div class="bar3">
            <div class="chips">
              <button v-for="d in p.depts" :key="d.key" class="chipbtn" :class="{ active: current?.key === d.key }" @click="dept = d.key">{{ d.label }} ({{ d.count }})</button>
            </div>
            <div class="filters">
              <select v-model="kind">
                <option value="all">Films et séries</option>
                <option value="movie">Films ({{ counts.movie }})</option>
                <option value="tv">Séries ({{ counts.tv }})</option>
              </select>
              <label class="chk"><input v-model="notSeen" type="checkbox" /> Pas encore vus</label>
              <label class="chk"><input v-model="notOwned" type="checkbox" /> Pas dans ma biblio</label>
              <select v-model="sort">
                <option value="popularity">Les plus connus</option>
                <option value="rating">Les mieux notés</option>
                <option value="date">Les plus récents</option>
              </select>
            </div>
          </div>

          <div v-if="session.permissions.canAdd && (missing('movie').length || missing('tv').length)" class="bulk">
            <template v-if="!bulk">
              <button v-if="missing('movie').length" @click="startBulk('movie')"><Plus />Ajouter les {{ missing('movie').length }} films manquants à Radarr</button>
              <button v-if="missing('tv').length && missing('tv').length <= 15" @click="startBulk('tv')"><Plus />Ajouter les {{ missing('tv').length }} séries manquantes à Sonarr</button>
              <span class="muted small">({{ current.label.toLowerCase() }}, réglages par défaut)</span>
            </template>
            <template v-else-if="bulk.confirm">
              <span>Ajouter {{ bulk.items.length }} titre{{ bulk.items.length > 1 ? 's' : '' }} à {{ bulk.type === 'movie' ? 'Radarr' : 'Sonarr' }} ?</span>
              <button class="primary" @click="runBulk">Confirmer</button>
              <button class="ghost" @click="bulk = null">Annuler</button>
            </template>
            <span v-else>Ajout en cours… {{ bulk.done }} / {{ bulk.items.length }}</span>
          </div>

          <p v-if="!items.length" class="muted pad">Aucun titre avec ces filtres.</p>
          <div class="grid">
            <PosterTile
              v-for="i in items"
              :key="i.key"
              :item="i"
              :badge="availBadge(i, mine)"
              :sub="sub(i)"
              @open="detail = i"
              @add="adding = i"
            />
          </div>
        </template>
      </div>
    </div>
    <div class="over">
      <DetailModal v-if="detail" :type="detail.type" :tmdb-id="detail.tmdbId" :target="detail.type === 'tv' ? 'Sonarr' : 'Radarr'" @close="detail = null" @add="(it) => (adding = { ...it, type: detail.type })" @dismiss="() => {}" />
      <AddDialog v-if="adding" :type="adding.type" :item="adding" :target="adding.type === 'tv' ? 'Sonarr' : 'Radarr'" @close="adding = null" @added="onAdded" />
    </div>
  </Teleport>
</template>

<style scoped>
.pbackdrop { position: fixed; inset: 0; z-index: 34; background: #000b; display: flex; justify-content: center; align-items: flex-start; padding: 32px 16px; overflow-y: auto; }
.over { position: relative; z-index: 38; }
.pmodal { position: relative; width: 100%; max-width: 1180px; background: var(--panel); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 60px #000c; min-height: 300px; }
.closer { position: absolute; right: 10px; top: 10px; z-index: 2; background: #0008; border-radius: 50%; padding: 6px; }
.closer .lucide { margin: 0; }
.pad { padding: 20px; }
.hero { display: flex; gap: 22px; padding: 22px; background: linear-gradient(180deg, #2a2440, var(--panel)); }
.photo { width: 160px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 12px; flex: none; background: var(--panel-2); }
.photo.none { display: grid; place-items: center; font-size: 36px; font-weight: 800; color: var(--muted); }
.hinfo { flex: 1; min-width: 0; }
h2 { margin: 0 0 4px; font-size: 26px; padding-right: 40px; }
.stats { display: flex; gap: 10px; margin: 12px 0; flex-wrap: wrap; }
.stats div { background: #0006; border-radius: 10px; padding: 8px 12px; }
.stats b { display: block; font-size: 18px; }
.stats span { color: var(--muted); font-size: 12px; }
.bio { color: #c9cdd8; font-size: 13.5px; max-width: 760px; margin: 0; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-line; }
.bio.open { -webkit-line-clamp: unset; }
.more { padding: 2px 0; font-size: 12.5px; }
.acts { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.acts .btn { display: inline-flex; align-items: center; gap: 4px; padding: 7px 12px; border-radius: 8px; color: var(--muted); text-decoration: none; }
.following { background: #3d1b26; color: #ff5c8a; }
.bar3 { display: flex; gap: 10px; justify-content: space-between; align-items: center; padding: 14px 22px 8px; flex-wrap: wrap; }
.chips, .filters { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
.chk input { accent-color: var(--accent); }
.bulk { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 4px 22px 10px; font-size: 13.5px; }
.small { font-size: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 16px 14px; padding: 6px 22px 24px; }
.grid :deep(.tile) { width: auto; min-width: 0; }
@media (max-width: 720px) {
  .pbackdrop { padding: 0; }
  .pmodal { border-radius: 0; min-height: 100vh; }
  /* en-tête compact : photo à gauche du nom, chiffres sur une ligne */
  .hero { display: grid; grid-template-columns: 76px 1fr; column-gap: 14px; align-items: center; padding: 16px 14px 12px; }
  .hinfo { display: contents; }
  .photo { width: 76px; grid-row: 1 / span 2; align-self: start; }
  .photo.none { font-size: 24px; }
  h2 { font-size: 21px; padding-right: 40px; align-self: end; }
  .hinfo > .muted { font-size: 13px; align-self: start; }
  .stats, .bio, .more, .acts { grid-column: 1 / -1; }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 12px 0 10px; }
  .stats div { padding: 6px 4px; text-align: center; }
  .stats b { font-size: 16px; }
  .stats span { font-size: 10.5px; line-height: 1.2; display: block; }
  .bio { -webkit-line-clamp: 3; }
  .acts { margin-top: 10px; gap: 6px; }
  .acts > button { flex: 1; justify-content: center; white-space: nowrap; }
  .long { display: none; }
  .filters { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; width: 100%; }
  .filters select { width: 100%; min-width: 0; }
  .chk { font-size: 12.5px; order: 1; }
  .bulk > button { font-size: 13px; }
  .bar3 { padding: 10px 12px 6px; }
  .chips { flex-wrap: nowrap; overflow-x: auto; width: 100%; padding-bottom: 4px; }
  .chipbtn { white-space: nowrap; }
  .bulk { padding: 4px 12px 10px; }
  .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 8px; padding: 6px 12px 80px; }
}
</style>
