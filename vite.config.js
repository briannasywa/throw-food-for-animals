import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
  ],
  server: {
    host: '0.0.0.0', // Expose ke seluruh jaringan lokal (LAN/Wi-Fi)
    port: 5173,
  },
  build: {
    rolldownOptions: {
      output: {
        // three.js (+ addons postprocessing/utils) di chunk vendor sendiri: isinya hanya berubah saat versi three
        // dinaikkan, jadi tetap ter-cache browser di antara update game (chunk game kecil yang berganti hash).
        // ethers & @supabase/supabase-js tidak masuk grup ini: tetap chunk lazy dari import() dinamis (web3 / cloud save).
        codeSplitting: {
          groups: [
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 10 },
          ],
        },
      },
    },
    // Batas peringatan dinaikkan sedikit karena chunk vendor three.js sendiri ±560 kB (±140 kB gzip, r187): satu
    // library, dimuat sekali & di-cache lama; memecahnya lagi tidak mengurangi yang harus diunduh. Chunk lain
    // (game ±365 kB, ethers ±405 kB, supabase ±220 kB) di bawah 500 kB, jadi batas ini tetap menangkap chunk yang membengkak.
    chunkSizeWarningLimit: 600,
  },
});
