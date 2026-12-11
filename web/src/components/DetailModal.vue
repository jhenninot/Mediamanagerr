<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, session, openPerson } from '../api.js';
import { streamingUrl, onStreamingClick, appLink, jellyfinAppLink } from '../util.js';
import { notify, streaming, loadStreaming } from '../api.js';

const origin = location.origin; // YouTube exige l'origine de la page (sinon erreur 153)
import { X, ArrowLeft, TriangleAlert, Star, Lightbulb, ExternalLink, Play, EyeOff, Check } from 'lucide-vue-next';
import FavButton from './FavButton.vue';
import JellyfinIcon from './JellyfinIcon.vue';

const props = defineProps({
  type: String,
  tmdbId: Number,
  because: { type: Array, default: () => [] },
  target: String,
  refreshKey: Number, // change après un ajout pour recharger l'état des services
});
const emit = defineEmits(['close', 'add', 'dismiss']);
useBackClose(() => emit('close'));

// Pile de navigation : on peut ouvrir un titre similaire puis revenir
const stack = ref([{ tmdbId: props.tmdbId, because: props.because }]);
const current = computed(() => stack.value[stack.value.length - 1]);
const d = ref(null);
const error = ref('');
const playing = ref(false);
const scroller = ref(null);
const isTv = computed(() => props.type === 'tv');

async function load() {
  d.value = null;
  error.value = '';
  playing.value = false;
  try {
    d.value = await api.details(props.type, current.value.tmdbId);
  } catch (e) {
    error.value = e.message;
  }
  scroller.value?.scrollTo({ top: 0 });
}

function openSimilar(s) {
  stack.value.push({ tmdbId: s.tmdbId, because: [] });
  load();
}
function back() {
  stack.value.pop();
  load();
}

watch(() => props.refreshKey, load);

const onKey = (e) => e.key === 'Escape' && emit('close');
onMounted(() => {
  load();
  loadStreaming().catch(() => {});
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
});
onUnmounted(() => {
  document.removeEventListener('keydown', onKey);
  document.body.style.overflow = '';
});

const fmt = (n) => (n || 0).toLocaleString('fr-FR');
const duration = computed(() => {
  const m = d.value?.runtime;
  if (!m) return '';
  if (isTv.value) return `~${m} min / épisode`;
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
});
const arrState = computed(() => {
  const a = d.value?.services?.arr;
  if (!a) return null;
  if (!a.present) return isTv.value ? 'Non suivie' : 'Non suivi';
  if (isTv.value) {
    const files = a.episodeCount ? ` · ${a.episodeFileCount}/${a.episodeCount} épisodes` : '';
    return `${a.monitored ? 'Suivie' : 'Présente, non surveillée'}${files}`;
  }
  return a.hasFile ? 'Téléchargé' : a.monitored ? 'Suivi, en attente' : 'Présent, non surveillé';
});
// Déjà dans Jellyfin : on n'affiche plus Sonarr / Radarr (ni « Ajouter à »), Jellyfin suffit
const inJellyfin = computed(() => d.value?.services?.jellyfin === true);
const present = computed(() => d.value?.services?.arr?.present);

// « Regarder sur… » : lien exact vers la fiche du titre sur le service (JustWatch), sinon recherche sur le service
const mine = computed(() => new Set(streaming.selected));
const watchOn = computed(() =>
  (d.value?.providers.flatrate || []).map((p) => {
    const exact = d.value.providers.exact?.[p.key];
    return {
      ...p,
      exact: !!exact,
      mine: mine.value.has(p.key),
      href: exact ? appLink(exact, d.value.title) : streamingUrl(p.name, d.value.title, d.value.providers.link) || '#',
    };
  }),
);
// Apple TV via Canal+ (réglage de Mes abonnements) : les titres Apple TV s'ouvrent dans l'appli Canal+.
// JustWatch ne donne pas le lien Canal+ de ces titres : fiche Google « regarder sur Canal+ ».
const viaCanal = computed(() => {
  const list = watchOn.value;
  if (streaming.appleVia !== 'canal' || !mine.value.has('apple tv') || list.some((p) => p.key === 'canal+' && p.mine)) return null;
  const apple = list.find((p) => p.key === 'apple tv');
  if (!apple) return null;
  return { key: 'canal+', name: 'Canal+', via: 'Apple TV', logo: null, exact: false, mine: true, href: streamingUrl('Canal+', d.value.title) };
});
const watchMine = computed(() => [...(viaCanal.value ? [viaCanal.value] : []), ...watchOn.value.filter((p) => p.mine && !(viaCanal.value && p.key === 'apple tv'))]);
const jellyfinItem = computed(() => d.value?.services?.jellyfinItem || null);
function onWatch(p) {
  if (!p.exact) onStreamingClick(d.value.title, p.name, notify);
}
const KIND = { rent: 'location', buy: 'achat' };

function add() {
  emit('add', { tmdbId: d.value.tmdbId, title: d.value.title });
}
function dismiss() {
  emit('dismiss', { tmdbId: d.value.tmdbId });
  if (stack.value.length > 1) back();
  else emit('close');
}
function playTrailer() {
  playing.value = true;
  document.getElementById('mm-trailer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <button class="icon-only close" title="Fermer (Échap)" @click="emit('close')"><X /></button>
      <button v-if="stack.length > 1" class="icon-only back" title="Retour" @click="back"><ArrowLeft /></button>

      <!-- la fiche tient dans la fenêtre et défile à l'intérieur (le haut n'est jamais hors de l'écran) -->
      <div ref="scroller" class="scroll">
      <div v-if="error" class="pad error"><TriangleAlert /> {{ error }}</div>
      <div v-else-if="!d" class="spinner"></div>

      <template v-else>
        <div class="hero" :style="d.backdrop ? { backgroundImage: `url(${d.backdrop})` } : {}"></div>

        <div class="top">
          <div class="poster">
            <img v-if="d.poster" :src="d.poster" :alt="d.title" />
            <span v-else>{{ d.title }}</span>
          </div>
          <div class="info">
            <h1>{{ d.title }} <span v-if="d.year">({{ d.year }})</span></h1>
            <div class="sub">
              <span v-if="d.originalTitle && d.originalTitle !== d.title">Titre original : {{ d.originalTitle }} · </span>
              <span v-if="d.networks.length">{{ d.networks.join(', ') }} · </span>
              <span v-if="d.creators.length">{{ isTv ? 'Créée par' : 'Réalisé par' }} {{ d.creators.join(', ') }}</span>
            </div>
            <p v-if="d.tagline" class="tagline">« {{ d.tagline }} »</p>
            <div class="meta">
              <span v-if="inJellyfin" class="jf-badge" title="Ce titre est dans votre bibliothèque Jellyfin"><JellyfinIcon />Dans Jellyfin</span>
              <span v-if="d.rating" class="rating"><Star class="fill" /> {{ String(d.rating).replace('.', ',') }}</span>
              <span v-if="d.votes" class="muted">{{ fmt(d.votes) }} votes</span>
              <span v-if="d.seasonCount">· {{ d.seasonCount }} saison{{ d.seasonCount > 1 ? 's' : '' }} · {{ d.episodeCount }} épisodes</span>
              <span v-if="duration">· {{ duration }}</span>
              <span v-for="g in d.genres" :key="g" class="chip">{{ g }}</span>
            </div>
            <div v-if="current.because?.length" class="why">
              <Lightbulb /> Suggéré parce que vous avez aimé
              <template v-for="(t, i) in current.because" :key="t"><b>{{ t }}</b>{{ i < current.because.length - 2 ? ', ' : i === current.because.length - 2 ? ' et ' : '' }}</template>
            </div>
            <div v-if="watchMine.length || jellyfinItem" class="watch">
              <a v-for="(p, i) in watchMine" :key="p.key" class="btn" :class="{ primary: i === 0 }" :href="p.href" target="_blank" rel="noopener noreferrer" :title="p.exact ? `Ouvrir « ${d.title} » dans ${p.name}` : `Chercher « ${d.title} » sur ${p.name}`" @click="onWatch(p)">
                <img v-if="p.logo" :src="p.logo" alt="" />{{ i === 0 ? 'Regarder sur ' : '' }}{{ p.name }}<small v-if="p.via" class="via">({{ p.via }})</small>
              </a>
              <a v-if="jellyfinItem" class="btn" :class="{ primary: !watchMine.length }" :href="jellyfinAppLink(jellyfinItem)" target="_blank" rel="noopener" title="Dans votre bibliothèque Jellyfin">
                <Play />Lire dans Jellyfin
              </a>
            </div>
            <div class="actions">
              <template v-if="inJellyfin"></template>
              <a v-else-if="present && d.services.arr.link" class="btn primary" :href="d.services.arr.link" target="_blank" rel="noopener"><ExternalLink />Ouvrir dans {{ target }}</a>
              <button v-else-if="session.permissions.canAdd" class="btn primary" @click="add">+ Ajouter à {{ target }}</button>
              <FavButton class="btn" :type="type" :tmdb-id="current.tmdbId" label />
              <button v-if="d.trailer" class="btn" @click="playTrailer"><Play />Bande-annonce</button>
              <a class="btn" :href="d.links.tmdb" target="_blank" rel="noopener"><ExternalLink />TMDB</a>
              <a v-if="d.links.imdb" class="btn" :href="d.links.imdb" target="_blank" rel="noopener"><ExternalLink />IMDb</a>
              <button class="btn ghost" title="Ne plus proposer ce titre" @click="dismiss"><EyeOff />Pas intéressé</button>
            </div>
          </div>
        </div>

        <div class="body">
          <div class="main">
            <h3>Synopsis</h3>
            <p class="overview">{{ d.overview || 'Pas de résumé disponible.' }}</p>

            <template v-if="d.cast.length || d.crew?.length">
              <h3>Équipe et distribution</h3>
              <div class="cast">
                <button v-for="c in d.crew || []" :key="`crew-${c.id}`" class="person crew" :title="`Voir les titres de ${c.name}`" @click="openPerson(c.id)">
                  <img v-if="c.photo" :src="c.photo" :alt="c.name" loading="lazy" />
                  <i v-else>{{ c.name.split(' ').map((w) => w[0]).slice(0, 2).join('') }}</i>
                  <span>{{ c.name }}</span>
                  <small>{{ c.job }}</small>
                </button>
                <component :is="c.id ? 'button' : 'div'" v-for="c in d.cast" :key="c.name + c.character" class="person" :title="c.id ? `Voir les titres de ${c.name}` : ''" @click="c.id && openPerson(c.id)">
                  <img v-if="c.photo" :src="c.photo" :alt="c.name" loading="lazy" />
                  <i v-else>{{ c.name.split(' ').map((w) => w[0]).slice(0, 2).join('') }}</i>
                  <span>{{ c.name }}</span>
                  <small v-if="c.character">{{ c.character }}</small>
                </component>
              </div>
            </template>

            <template v-if="d.trailer">
              <h3>Bande-annonce</h3>
              <div id="mm-trailer" class="trailer">
                <iframe
                  v-if="playing"
                  :src="`https://www.youtube-nocookie.com/embed/${d.trailer.key}?autoplay=1&rel=0&origin=${encodeURIComponent(origin)}`"
                  referrerpolicy="strict-origin-when-cross-origin"
                  title="Bande-annonce"
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowfullscreen
                ></iframe>
                <button v-else class="thumb" :style="{ backgroundImage: `url(https://i.ytimg.com/vi/${d.trailer.key}/hqdefault.jpg)` }" @click="playing = true">
                  <span class="play"><Play class="fill" /></span>
                  <span class="label">{{ d.trailer.name }}{{ d.trailer.language ? ` · ${d.trailer.language.toUpperCase()}` : '' }}</span>
                </button>
              </div>
            </template>

            <template v-if="d.similar.length">
              <h3>Titres similaires</h3>
              <div class="similar">
                <button v-for="s in d.similar" :key="s.tmdbId" class="sim" :title="s.title" @click="openSimilar(s)">
                  <img v-if="s.poster" :src="s.poster" :alt="s.title" loading="lazy" />
                  <i v-else>{{ s.title }}</i>
                  <span>{{ s.title }}</span>
                  <small>{{ s.year }}<template v-if="s.rating"> · <Star class="fill star" /> {{ s.rating }}</template></small>
                </button>
              </div>
            </template>
          </div>

          <aside class="side">
            <h3>Où regarder en France</h3>
            <div v-if="d.providers.flatrate.length" class="prov">
              <a v-for="p in watchOn" :key="p.name" :href="p.href" :title="p.exact ? `Ouvrir « ${d.title} » dans ${p.name}` : `Chercher « ${d.title} » sur ${p.name}`" target="_blank" @click="onWatch(p)" rel="noopener noreferrer">
                <img v-if="p.logo" :src="p.logo" alt="" />{{ p.name }}
              </a>
            </div>
            <p v-else class="muted small">Pas disponible en streaming par abonnement.</p>
            <template v-if="d.providers.other?.length">
              <h4>En location ou à l'achat</h4>
              <div class="prov other">
                <a v-for="o in d.providers.other" :key="o.key" :href="appLink(o.url, d.title)" target="_blank" rel="noopener noreferrer" :title="`Ouvrir « ${d.title} » sur ${o.name}`">
                  {{ o.name }} <small>· {{ KIND[o.kind] }}<template v-if="o.price"> {{ o.price }}</template></small>
                </a>
              </div>
            </template>

            <h3>Dans vos services</h3>
            <dl>
              <template v-if="d.services.jellyfin !== undefined">
                <dt>Jellyfin</dt>
                <dd>{{ d.services.jellyfin === null ? 'Indisponible' : d.services.jellyfin ? 'Dans la bibliothèque' : 'Pas dans la bibliothèque' }}</dd>
              </template>
              <template v-if="arrState && !inJellyfin">
                <dt>{{ target }}</dt>
                <dd>
                  <a v-if="present && d.services.arr.link" :href="d.services.arr.link" target="_blank" rel="noopener">{{ arrState }}<ExternalLink class="after" /></a>
                  <template v-else>{{ arrState }}</template>
                </dd>
              </template>
              <template v-if="d.services.downloads !== undefined && !(inJellyfin && !d.services.downloads?.length)">
                <dt>qBittorrent</dt>
                <dd v-if="!d.services.downloads?.length">Aucun téléchargement</dd>
                <dd v-else>
                  <div v-for="t in d.services.downloads" :key="t.name" class="dl" :title="t.name">
                    {{ Math.round(t.progress * 100) }} % · {{ t.name }}
                  </div>
                </dd>
              </template>
            </dl>

            <template v-if="d.seasons.length">
              <h3>Saisons</h3>
              <div class="seasons">
                <div v-for="s in d.seasons" :key="s.number">
                  <span>{{ s.name }}</span>
                  <span class="muted">{{ s.year || '—' }} · {{ s.episodes }} ép.</span>
                </div>
              </div>
            </template>

            <h3>Infos</h3>
            <dl>
              <template v-if="d.status"><dt>Statut</dt><dd>{{ d.status }}</dd></template>
              <template v-if="d.language"><dt>Langue</dt><dd>{{ d.language }}</dd></template>
              <template v-if="d.countries.length"><dt>Pays</dt><dd>{{ d.countries.join(', ') }}</dd></template>
              <template v-if="d.certification"><dt>Âge conseillé</dt><dd>{{ d.certification }}</dd></template>
            </dl>
          </aside>
        </div>

        <!-- Barre d'actions fixe sur téléphone -->
        <div class="sticky">
          <a v-if="inJellyfin && jellyfinItem" class="btn primary" :href="jellyfinAppLink(jellyfinItem)" target="_blank" rel="noopener"><Play />Jellyfin</a>
          <template v-else-if="inJellyfin"></template>
          <a v-else-if="present && d.services.arr.link" class="btn primary" :href="d.services.arr.link" target="_blank" rel="noopener"><ExternalLink />Ouvrir</a>
          <button v-else-if="session.permissions.canAdd" class="btn primary" @click="add">+ {{ target }}</button>
          <button v-if="d.trailer" class="btn" @click="playTrailer"><Play />Bande-annonce</button>
          <button class="icon-only btn ghost" title="Pas intéressé" @click="dismiss"><EyeOff /></button>
        </div>
      </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.jf-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px 3px 7px; border-radius: 99px; font-size: 12.5px; font-weight: 700; background: #0d0f1a; color: #fff; box-shadow: inset 0 0 0 1px #7b6fd688; }
.jf-badge .jf-icon { width: 15px; height: 15px; }
.backdrop { position: fixed; inset: 0; z-index: 30; background: #000b; display: flex; justify-content: center; align-items: flex-start; padding: 32px 16px; overflow: hidden; }
.modal { position: relative; width: 100%; max-width: 980px; background: var(--panel); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 60px #000c; min-height: 300px; max-height: 100%; display: flex; flex-direction: column; }
.scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.pad { padding: 24px; }
.close, .back { position: absolute; top: 14px; z-index: 5; width: 38px; height: 38px; border-radius: 50%; background: #000a; font-size: 17px; padding: 0; }
.close { right: 14px; }
.back { left: 14px; }
.hero { height: 280px; background: linear-gradient(120deg, #3b3a2a, #1d2a33 45%, #40261c) center / cover no-repeat; position: relative; }
.hero::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to bottom, #1b1e2633 0%, var(--panel) 100%); }
.top { display: flex; gap: 24px; padding: 0 28px; margin-top: -160px; position: relative; z-index: 2; }
.poster { width: 190px; flex: none; aspect-ratio: 2 / 3; border-radius: 12px; overflow: hidden; background: var(--panel-2); box-shadow: 0 10px 30px #0009; display: grid; place-items: center; text-align: center; color: var(--muted); }
.poster img { width: 100%; height: 100%; object-fit: cover; }
.info { padding-top: 80px; min-width: 0; }
h1 { margin: 0; font-size: 30px; line-height: 1.15; }
h1 span { font-weight: 400; color: var(--muted); font-size: 22px; }
.sub { color: var(--muted); font-size: 13px; margin: 4px 0 8px; }
.tagline { font-style: italic; color: #c9cdd8; margin: 0 0 10px; }
.meta { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; font-size: 13.5px; color: #c9cdd8; }
.meta .chip { margin: 0; }
.rating { background: #000; color: var(--accent); font-weight: 700; padding: 3px 10px; border-radius: 99px; }
.why { margin-top: 12px; font-size: 13.5px; background: #2a2412; border: 1px solid #5a4613; color: #f3d48a; border-radius: 10px; padding: 8px 12px; }
.why b { color: #fff; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.watch { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.watch .btn { gap: 8px; font-weight: 600; }
.watch img { width: 22px; height: 22px; border-radius: 5px; }
.watch .via { font-weight: 400; opacity: 0.75; }
.side h4 { font-size: 12.5px; color: var(--muted); font-weight: 600; margin: 12px 0 6px; }
.prov.other a { padding: 5px 10px; font-size: 12.5px; }
.prov.other small { color: var(--muted); }
.btn { display: inline-flex; align-items: center; gap: 4px; border-radius: 8px; padding: 9px 14px; background: var(--panel-2); color: var(--text); font-size: 14px; text-decoration: none; }
.btn.primary { background: var(--accent); color: #1a1300; font-weight: 700; }
.btn.ghost { background: transparent; color: var(--muted); }
.body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 26px; padding: 24px 28px 28px; }
h3 { font-size: 12.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 22px 0 10px; }
.main > h3:first-child, .side > h3:first-child { margin-top: 0; }
.overview { margin: 0; white-space: pre-line; }
.cast { display: flex; gap: 14px; overflow-x: auto; padding-bottom: 6px; }
.cast > .person { width: 84px; flex: none; text-align: center; font-size: 12px; background: none; padding: 0; border-radius: 10px; color: var(--text); display: block; }
.cast > button.person:hover span { color: var(--accent); }
.cast > button.person:hover img, .cast > button.person:hover i { outline: 2px solid var(--accent); }
.cast > .crew small { color: #b9a6ff; }
.cast > .person span { display: block; }
.cast img, .cast i { display: grid; place-items: center; width: 68px; height: 68px; margin: 0 auto 6px; border-radius: 50%; object-fit: cover; background: var(--panel-2); font-style: normal; color: var(--muted); font-weight: 700; }
.cast small { display: block; color: var(--muted); }
.trailer { aspect-ratio: 16 / 9; border-radius: 12px; overflow: hidden; background: #000; }
.trailer iframe { width: 100%; height: 100%; border: 0; }
.thumb { width: 100%; height: 100%; padding: 0; border-radius: 0; background: #222 center / cover no-repeat; position: relative; display: grid; place-items: center; }
.play { width: 62px; height: 62px; border-radius: 50%; background: #e53935; display: grid; place-items: center; font-size: 22px; color: #fff; box-shadow: 0 6px 20px #0008; }
.label { position: absolute; left: 0; right: 0; bottom: 0; padding: 20px 12px 10px; text-align: left; font-size: 12.5px; background: linear-gradient(transparent, #000c); }
.similar { display: flex; gap: 12px; overflow-x: auto; padding-bottom: 6px; }
.sim { width: 104px; flex: none; padding: 0; background: none; text-align: left; font-size: 12.5px; }
.sim img, .sim i { display: grid; place-items: center; width: 100%; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 8px; background: var(--panel-2); margin-bottom: 4px; font-style: normal; color: var(--muted); padding: 4px; text-align: center; }
.sim span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sim small { color: var(--muted); }
.side { background: var(--panel-2); border-radius: 12px; padding: 16px; font-size: 13.5px; align-self: start; }
.prov { display: flex; gap: 8px; flex-wrap: wrap; }
.prov a { display: flex; align-items: center; gap: 6px; background: var(--panel); padding: 5px 10px 5px 5px; border-radius: 8px; color: var(--text); text-decoration: none; }
.prov img { width: 24px; height: 24px; border-radius: 5px; }
dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; }
dt { color: var(--muted); }
dd { margin: 0; min-width: 0; }
.dl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; }
.seasons > div { display: flex; justify-content: space-between; gap: 10px; padding: 6px 0; border-bottom: 1px solid #30343f; }
.small { font-size: 12.5px; margin: 0; }
.sticky { display: none; }

@media (max-width: 760px) {
  .backdrop { padding: 0; }
  .modal { border-radius: 0; height: 100%; }
  .scroll { padding-bottom: 72px; }
  .hero { height: 200px; }
  .top { flex-direction: column; align-items: center; text-align: center; margin-top: -120px; padding: 0 16px; gap: 14px; }
  .poster { width: 140px; }
  .info { padding-top: 0; }
  h1 { font-size: 23px; }
  .meta { justify-content: center; }
  .why { text-align: left; }
  .actions { display: none; }
  .watch { justify-content: center; width: 100%; }
  .watch .btn { flex: 1 1 100%; justify-content: center; padding: 11px 14px; }
  .body { display: block; padding: 18px 16px; }
  .side { margin-top: 22px; }
  .sticky { display: flex; gap: 8px; position: fixed; left: 0; right: 0; bottom: 0; z-index: 6; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: #1b1e26f2; border-top: 1px solid #2d313c; }
  .sticky .btn { flex: 1; justify-content: center; }
  .sticky .btn.ghost { flex: 0 0 auto; }
}
</style>
