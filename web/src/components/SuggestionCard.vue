<script setup>
import { ref } from 'vue';
import { session } from '../api.js';
import { Star, Info, EyeOff } from 'lucide-vue-next';

defineProps({ item: Object, target: String });
defineEmits(['add', 'dismiss', 'open']);

const broken = ref(false);
</script>

<template>
  <article class="card">
    <div class="poster" title="Voir la fiche" @click="$emit('open')">
      <img v-if="item.poster && !broken" :src="item.poster" :alt="item.title" loading="lazy" @error="broken = true" />
      <div v-else class="noposter">{{ item.title }}</div>
      <span v-if="item.rating" class="rating"><Star class="fill" /> {{ item.rating }}</span>
    </div>
    <div class="body">
      <h3 class="title" :title="item.originalTitle" @click="$emit('open')">{{ item.title }} <span class="muted">{{ item.year }}</span></h3>
      <div class="genres"><span v-for="g in item.genres.slice(0, 3)" :key="g" class="chip">{{ g }}</span></div>
      <p v-if="item.because.length" class="because">Parce que vous avez aimé <strong>{{ item.because.join(', ') }}</strong></p>
      <p v-else class="because muted">Tendance de la semaine</p>

      <div class="actions">
        <button v-if="session.permissions.canAdd" class="primary" @click="$emit('add')">+ {{ target }}</button>
        <span v-else class="spacer"></span>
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
.actions .primary, .actions .spacer { flex: 1; }
</style>
