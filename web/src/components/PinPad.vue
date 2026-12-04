<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { Delete } from 'lucide-vue-next';

// Pavé numérique pour le code PIN (télécommande : flèches + OK ; clavier : chiffres)
const props = defineProps({ title: String, sub: String, error: String, busy: Boolean });
const emit = defineEmits(['submit', 'cancel']);
const digits = ref('');

function press(d) {
  if (props.busy || digits.value.length >= 4) return;
  digits.value += d;
  if (digits.value.length === 4) emit('submit', digits.value);
}
const erase = () => (digits.value = digits.value.slice(0, -1));
// code refusé (ou nouvelle étape) : on recommence
watch(
  () => [props.error, props.title],
  () => (digits.value = ''),
);
function onKey(e) {
  if (/^\d$/.test(e.key)) {
    e.preventDefault();
    press(e.key);
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="pinpad">
    <slot />
    <h2>{{ title }}</h2>
    <p v-if="sub" class="muted">{{ sub }}</p>
    <div class="dots" :class="{ shake: error }"><i v-for="n in 4" :key="n" :class="{ on: digits.length >= n }"></i></div>
    <p class="error msg">{{ error || ' ' }}</p>
    <div class="keys">
      <button v-for="d in ['1', '2', '3', '4', '5', '6', '7', '8', '9']" :key="d" :data-tv-focus="d === '1' ? '' : null" @click="press(d)">{{ d }}</button>
      <button class="ghost small" @click="emit('cancel')">Annuler</button>
      <button @click="press('0')">0</button>
      <button class="ghost" title="Effacer" @click="erase"><Delete class="icon-only" /></button>
    </div>
  </div>
</template>

<style scoped>
.pinpad { display: flex; flex-direction: column; align-items: center; text-align: center; }
h2 { margin: 10px 0 4px; font-size: 22px; }
p { margin: 0; }
.dots { display: flex; gap: 14px; margin: 16px 0 6px; }
.dots i { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--muted); }
.dots i.on { background: var(--accent); border-color: var(--accent); }
.shake { animation: shake .3s; }
@keyframes shake { 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
.msg { min-height: 1.4em; font-size: 14px; }
.keys { display: grid; grid-template-columns: repeat(3, 64px); gap: 10px; margin-top: 8px; }
.keys button { height: 52px; font-size: 20px; font-weight: 700; border-radius: 12px; }
.keys button.small { font-size: 13px; font-weight: 500; }
.keys .lucide { margin: 0; }
</style>
