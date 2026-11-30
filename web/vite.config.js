import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    // en dev : npm run dev côté web + serveur Express sur 8080
    proxy: { '/api': 'http://localhost:8080' },
  },
});
