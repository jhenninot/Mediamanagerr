<script setup>
import { ref, computed } from 'vue';
import { session } from '../api.js';
import { Star, Plus, Check, CalendarClock } from 'lucide-vue-next';
import FavButton from './FavButton.vue';
import JellyfinIcon from './JellyfinIcon.vue';

// Affiche compacte des rangées « Populaires » (rang, badge possédé / disponibilité, note, ajout rapide)
defineEmits(['open', 'add']);
const props = defineProps({ item: Object, rank: Number, badge: Object, soon: Boolean, sub: String });
const broken = ref(false);
// Le serveur d'images TMDB refuse parfois une rafale de requêtes : on réessaie avant d'abandonner
const tries = ref(0);
const src = computed(() => (tries.value ? `${props.item.poster}?r=${tries.value}` : props.item.poster));
function onError() {
  if (tries.value >= 3) return (broken.value = true);
  setTimeout(() => tries.value++, 800 * (tries.value + 1) + Math.random() * 600);
}
const brokenLogo = ref(false);
</script>

<template>
  <article class="tile" :class="{ ranked: rank }">
    <span v-if="rank" class="rank" aria-hidden="true">{{ rank }}</span>
    <div class="pic">
      <div class="poster" tabindex="0" :title="item.title" @click="$emit('open')">
        <img v-if="item.poster && !broken" :src="src" alt="" loading="lazy" @error="onError" />
        <div v-else class="noposter">{{ item.title }}</div>
        <span v-if="badge" class="badge" :class="[badge.kind, { jf: badge.label === 'Dans Jellyfin' }]" :title="badge.label">
          <JellyfinIcon v-if="badge.label === 'Dans Jellyfin'" />
          <Check v-else-if="badge.kind === 'own'" />
          <img v-else-if="badge.logo && !brokenLogo" :src="badge.logo" alt="" @error="brokenLogo = true" />
          <span class="txt">{{ badge.label }}</span>
        </span>
        <span v-if="item.rating" class="rating"><Star class="fill" />{{ item.rating }}</span>
      </div>
      <FavButton class="heart" :type="item.type" :tmdb-id="item.tmdbId" />
      <button v-if="session.permissions.canAdd && !item.owned" class="add icon-only" title="Ajouter" @click="$emit('add')"><Plus /></button>
    </div>
    <div class="cap" @click="$emit('open')">
      <span class="t">{{ item.title }}</span>
      <span class="muted y"><CalendarClock v-if="soon" />{{ soon ? new Date(item.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : sub || item.year }}</span>
    </div>
  </article>
</template>

<style scoped>
.tile { position: relative; flex: none; width: 150px; }
.tile.ranked { width: 194px; padding-left: 44px; }
.rank { position: absolute; left: 0; bottom: 34px; font-size: 92px; line-height: .8; font-weight: 900; color: var(--bg); -webkit-text-stroke: 2px #5d6373; letter-spacing: -6px; pointer-events: none; z-index: 0; }
.pic { position: relative; z-index: 1; }
.poster { position: relative; aspect-ratio: 2 / 3; border-radius: 10px; overflow: hidden; background: var(--panel-2); cursor: pointer; }
.poster img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .2s; }
.poster:hover img { transform: scale(1.04); }
.noposter { display: grid; place-items: center; height: 100%; padding: 10px; text-align: center; color: var(--muted); font-size: 13px; }
.badge { position: absolute; left: 6px; top: 6px; max-width: calc(100% - 46px); display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 3px; border-radius: 99px; font-size: 10.5px; font-weight: 700; background: #000c; color: var(--text); }
.badge.own { background: #123d2be6; color: var(--ok); padding-left: 6px; }
.badge.jf { background: #0d0f1ae6; color: #fff; padding-left: 5px; box-shadow: inset 0 0 0 1px #7b6fd677; }
.badge.other { padding-left: 7px; color: #c9cdd8; }
.badge img { width: 16px; height: 16px; border-radius: 4px; }
.badge .lucide { width: 12px; height: 12px; margin: 0; }
.badge .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rating { position: absolute; right: 6px; bottom: 6px; display: inline-flex; align-items: center; gap: 3px; background: #000b; color: var(--accent); font-weight: 700; font-size: 11.5px; padding: 1px 7px; border-radius: 99px; }
.rating .lucide { width: 11px; height: 11px; margin: 0; }
.add { position: absolute; left: 6px; bottom: 6px; width: 28px; height: 28px; padding: 0; border-radius: 50%; background: var(--accent); color: #1a1300; display: grid; place-items: center; box-shadow: 0 2px 8px #0008; }
.add .lucide { margin: 0; width: 16px; height: 16px; }
.heart { position: absolute; right: 6px; top: 6px; width: 30px; height: 30px; padding: 0; border-radius: 50%; background: #000b; color: #fff; display: grid; place-items: center; }
.heart :deep(.lucide), .heart .lucide { margin: 0; width: 16px; height: 16px; }
.heart.on { background: #3d1b26e6; color: #ff5c8a; }
.cap { display: flex; flex-direction: column; padding: 6px 2px 0; cursor: pointer; }
.t { font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cap:hover .t { color: var(--accent); }
.y { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
.y .lucide { width: 12px; height: 12px; margin: 0; }

@media (max-width: 720px) {
  .tile { width: 118px; }
  .tile.ranked { width: 152px; padding-left: 34px; }
  .rank { font-size: 72px; letter-spacing: -5px; }
}
</style>
