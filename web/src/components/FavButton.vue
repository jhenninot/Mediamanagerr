<script setup>
import { computed, ref } from 'vue';
import { isFavorite, toggleFavorite } from '../api.js';
import { Heart } from 'lucide-vue-next';

// Cœur « favori » : icône seule (cartes, affiches) ou bouton avec libellé (fiche détaillée)
const props = defineProps({ type: String, tmdbId: Number, label: Boolean });
const on = computed(() => isFavorite(props.type, props.tmdbId));
const busy = ref(false);
async function toggle() {
  if (busy.value) return;
  busy.value = true;
  await toggleFavorite(props.type, props.tmdbId);
  busy.value = false;
}
</script>

<template>
  <button
    class="fav"
    :class="{ on, 'icon-only': !label, labeled: label }"
    :title="on ? 'Retirer de vos favoris' : 'Ajouter à vos favoris'"
    :aria-pressed="on"
    @click.stop="toggle"
  >
    <Heart :class="{ fill: on }" /><template v-if="label">{{ on ? 'Dans vos favoris' : 'Favori' }}</template>
  </button>
</template>

<style scoped>
.fav.on { color: #ff5c8a; }
.fav.labeled.on { background: #3d1b26; }
</style>
