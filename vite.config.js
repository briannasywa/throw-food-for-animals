import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';

/**
 * npm run dev: jalankan Vercel Functions (api/*.js, handler GET/POST standar Web) di dev server Vite, supaya server
 * game bisa dicoba tanpa `vercel dev`. Dengan VITE_GAME_TEST_AUTH=1 server memakai penyimpanan memori & akun uji
 * (GAME_STORE=memory, GAME_TEST_AUTH=1; lihat api/game.js). Tidak ikut build rilis (apply: 'serve').
 */
function devApi(env) {
  return {
    name: 'zootoss-dev-api',
    apply: 'serve',
    configureServer(server) {
      // Env server (bukan VITE_) dari .env* untuk api/*.js, tanpa menimpa yang sudah diset di shell
      Object.entries(env).forEach(([k, v]) => { if (!k.startsWith('VITE_') && process.env[k] === undefined) process.env[k] = v; });
      if (env.VITE_GAME_TEST_AUTH === '1') {
        process.env.GAME_STORE ??= 'memory';
        process.env.GAME_TEST_AUTH ??= '1';
      }
      // Server uji lokal saja: colekan room battle teman sebagai Server-Sent Events. Di production peran ini dipegang
      // Supabase Realtime (src/cloudSave.js → listenTopic, api/game.js → roomNotify).
      if (env.VITE_GAME_TEST_AUTH === '1') {
        server.middlewares.use('/__dev/room-events', async (req, res) => {
          try {
            const topic = new URL(req.url || '/', 'http://localhost').searchParams.get('topic') || '';
            const mod = await server.ssrLoadModule('/api/game.js');
            res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
            res.write(': connected\n\n');
            const off = mod.devRoomListen(topic, (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`));
            req.on('close', off);
          } catch (err) {
            server.config.logger.error(`[dev-api] room events: ${err?.stack || err}`);
            res.statusCode = 500;
            res.end();
          }
        });
      }
      server.middlewares.use(async (req, res, next) => {
        const m = /^\/api\/([a-z0-9-]+)\/?(?:\?|$)/i.exec(req.url || '');
        if (!m) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${m[1]}.js`);
          const handler = mod[req.method];
          if (typeof handler !== 'function') { res.statusCode = 405; res.end(); return; }
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const headers = {};
          ['content-type', 'authorization'].forEach(h => { if (req.headers[h]) headers[h] = req.headers[h]; });
          const response = await handler(new Request(`http://localhost${req.url}`, {
            method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
          }));
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          server.config.logger.error(`[dev-api] ${err?.stack || err}`);
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end('{"error":"server_error"}');
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    tailwindcss(),
    devApi(loadEnv(mode, process.cwd(), '')),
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
}));
