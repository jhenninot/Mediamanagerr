<script setup>
import { ref, computed } from 'vue';
import { session } from '../api.js';
import { streamingUrl, onStreamingClick } from '../util.js';
import { notify } from '../api.js';
import { Star, Info, EyeOff, Play, Download } from 'lucide-vue-next';
import FavButton from './FavButton.vue';

const props = defineProps({ item: Object, target: String, mine: { type: Set, default: () => new Set() } });
defineEmits(['add', 'dismiss', 'open']);

const broken = ref(false);

// Disponibilité en streaming (France) au regard des abonnements de l'utilisateur
const watch = computed(() => props.item.watch || null);
const avail = computed(() => (watch.value?.stream || []).filter((p) => props.mine.has(p.key)));
const badge = computed(() => {
  const w = watch.value;
  if (!w) return null;
  if (avail.value.length) {
    const first = avail.value[0];
    const label = avail.value.length > 1 ? avail.value.map((p) => p.name).slice(0, 2).join(', ') : `${first.free ? 'Gratuit sur' : 'Sur'} ${first.name}`;
    return { kind: 'have', label, logos: avail.value.slice(0, 2) };
  }
  if (w.stream?.length) return { kind: 'other', label: `Sur ${w.stream[0].name}${w.stream[0].free ? '' : ' (non abonné)'}` };
  if (w.rent) return { kind: 'other', label: 'En location / achat' };
  return { kind: 'dl', label: 'À télécharger' };
});
const brokenLogo = ref(new Set());
</script>

<template>
  <article class="card">
    <div class="poster" tabindex="0" title="Voir la fiche" @click="$emit('open')">
      <img v-if="item.poster && !broken" :src="item.poster" :alt="item.title" loading="lazy" @error="broken = true" />
      <div v-else class="noposter">{{ item.title }}</div>
      <span v-if="badge" class="avail" :class="badge.kind" :title="badge.label">
        <template v-if="badge.logos"><template v-for="p in badge.logos" :key="p.key"><img v-if="p.logo && !brokenLogo.has(p.key)" :src="p.logo" alt="" @error="brokenLogo = new Set([...brokenLogo, p.key])" /></template></template>
        <Download v-else-if="badge.kind === 'dl'" />
        <span class="txt">{{ badge.label }}</span>
      </span>
      <span v-if="item.rating" class="rating"><Star class="fill" /> {{ item.rating }}</span>
    </div>
    <div class="body">
      <h3 class="title" :title="item.originalTitle" @click="$emit('open')">{{ item.title }} <span class="muted">{{ item.year }}</span></h3>
      <div class="genres"><span v-for="g in item.genres.slice(0, 3)" :key="g" class="chip">{{ g }}</span></div>
      <p v-if="item.people?.length" class="because">Parce que vous suivez <strong>{{ item.people.join(', ') }}</strong></p>
      <p v-else-if="item.because.length" class="because">Parce que vous avez aimé <strong>{{ item.because.join(', ') }}</strong></p>
      <p v-else class="because muted">Tendance de la semaine</p>

      <div class="actions">
        <a v-if="avail.length" class="button watch" :href="streamingUrl(avail[0].name, item.title, watch.link)" target="_blank" rel="noopener noreferrer" :title="`Regarder sur ${avail[0].name}`" @click="onStreamingClick(item.title, avail[0].name, notify)"><Play />Regarder</a>
        <button v-if="session.permissions.canAdd" :class="avail.length ? 'ghost add-2' : 'primary'" @click="$emit('add')">+ {{ target }}</button>
        <span v-else class="spacer"></span>
        <FavButton class="ghost" :type="item.type" :tmdb-id="item.tmdbId" />
        <button class="icon-only ghost" title="Voir la fiche" @click="$emit('open')"><Info /></button>
        <button class="icon-only ghost" title="Pas intéressé : ne plus proposer" @click="$emit('dismiss')"><EyeOff /></button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card { background: var(--panel); border-radius: var(--radius); overflow: hidden; display: flex; flex-direction: column; }
.poster { position: relative; aspect-ratio: 2 / 3; background: var(--panel-2); cursor: pointer; }
.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.noposter { display: grid; place-items: center; height: 100%; padding: 12px; text-align: center; color: var(--muted); }
.rating { position: absolute; top: 8px; right: 8px; background: #000b; color: var(--accent); font-weight: 700; font-size: 13px; padding: 2px 8px; border-radius: 99px; }
.body { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
h3 { font-size: 15px; margin: 0; }
.title { cursor: pointer; }
.title:hover { color: var(--accent); }
.poster img { transition: transform .2s; }
.poster:hover img { transform: scale(1.03); }
.poster { overflow: hidden; }
h3 .muted { font-weight: 400; font-size: 13px; }
.because { font-size: 12.5px; margin: 0; color: #c9cdd8; }
.because strong { color: var(--text); }
.actions { display: flex; gap: 6px; margin-top: auto; padding-top: 6px; }
.actions .primary, .actions .spacer, .actions .watch { flex: 1; }
.watch { display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; padding: 7px 10px; background: var(--panel-2); color: var(--text); text-decoration: none; font-size: 13.5px; font-weight: 600; }
.watch:hover { filter: brightness(1.2); }
.actions .primary { white-space: nowrap; padding-left: 8px; padding-right: 8px; }
.actions .icon-only { padding-left: 7px; padding-right: 7px; }
.add-2 { font-size: 13px; padding: 7px 8px; white-space: nowrap; }
.avail { position: absolute; left: 8px; top: 8px; max-width: calc(100% - 80px); display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px 3px 4px; border-radius: 99px; font-size: 11.5px; font-weight: 700; background: #000c; color: var(--text); }
.avail.dl, .avail.other { background: #3a2f10e6; color: var(--accent); padding-left: 8px; }
.avail.dl .lucide { width: 13px; height: 13px; }
.avail img { width: 20px; height: 20px; border-radius: 5px; }
.avail .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.avail.have .txt { padding-left: 2px; }
</style>
