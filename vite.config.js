import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// Env server-only untuk Vercel Function di api/ (BUKAN VITE_: tidak pernah masuk ke bundle browser)
const SERVER_ENV = ['RELAYER_PRIVATE_KEY', 'BASE_SEPOLIA_RPC_URL', 'SHOP_CONTRACT_ADDRESS'];

/**
 * Dev saja: jalankan Vercel Function di api/*.js (export GET/POST(request) → Response) di dev server,
 * supaya `npm run dev` bisa memakai /api/relay-purchase seperti di Vercel.
 */
function vercelApiDev() {
  return {
    name: 'zoo-toss-vercel-api-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res, next) => {
        const name = (req.url || '').split('?')[0].replace(/^\//, '');
        if (!/^[a-z0-9-]+$/.test(name)) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`);
          const handler = mod[req.method];
          if (!handler) { res.statusCode = 405; return res.end('Method Not Allowed'); }
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const request = new Request(`http://localhost/api/${name}`, {
            method: req.method,
            headers: { 'content-type': req.headers['content-type'] || '', 'x-forwarded-for': req.socket.remoteAddress || '' },
            body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
          });
          const response = await handler(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          if (/Failed to load url|does not exist/i.test(String(err?.message))) return next();
          console.error('[api dev]', err);
          res.statusCode = 500;
          res.end('api error');
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const k of SERVER_ENV) if (env[k] && !process.env[k]) process.env[k] = env[k];
  return {
    plugins: [
      tailwindcss(),
      vercelApiDev(),
    ],
    server: {
      host: '0.0.0.0', // Expose ke seluruh jaringan lokal (LAN/Wi-Fi)
      port: 5173,
    },
  };
});
