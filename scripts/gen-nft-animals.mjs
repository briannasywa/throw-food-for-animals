#!/usr/bin/env node
// Generate 512x512 PNG images for all Zoo Toss animals into public/nft-animals/<animalId>.png
// Used as public NFT artwork URLs (https://<domain>/nft-animals/<animalId>.png) for MetaMask / ZooTossChampions.sol.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'nft-animals');
mkdirSync(outDir, { recursive: true });

const server = await createServer({
  root,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});
await server.listen();
const addr = server.httpServer.address();
const baseUrl = `http://127.0.0.1:${addr.port}`;

const launchArgs = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome', args: launchArgs });
} catch {
  browser = await chromium.launch({ headless: true, args: launchArgs });
}

try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('[console.error]', msg.text()); });
  const rawHtml = `<!doctype html><html><body><script type="module">
        import * as THREE from 'three';
        import { ZONES } from '/src/gameData.js';
        import { ANIMAL_SPECS } from '/src/voxelAnimals.js';
        import { buildAnimal } from '/src/voxel/voxel-builder.js';

        const SIZE = 512;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(1);
        renderer.setSize(SIZE, SIZE);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NoToneMapping;

        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight('#D6ECFF', '#D8CFA8', 1.5));
        const sun = new THREE.DirectionalLight('#FFF7E6', 2.3);
        sun.position.set(0.5, 1, 1.2);
        scene.add(sun);

        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
        const outCanvas = document.createElement('canvas');
        outCanvas.width = SIZE;
        outCanvas.height = SIZE;
        const ctx = outCanvas.getContext('2d');

        const hex = (n) => '#' + n.toString(16).padStart(6, '0');

        window.__renderAll = () => {
          const results = [];
          for (const zone of ZONES) {
            const bg1 = hex(zone.stripes[0]);
            const bg2 = hex(zone.stripes[1]);
            const accent = hex(zone.accent);
            for (const animal of zone.animals) {
              const spec = ANIMAL_SPECS[animal.id];
              if (!spec) continue;

              const built = buildAnimal(spec, { castShadow: false });
              const g = built.group;
              g.rotation.y = -Math.PI / 5;
              scene.add(g);

              const box = new THREE.Box3().setFromObject(g);
              const center = box.getCenter(new THREE.Vector3());
              const size = box.getSize(new THREE.Vector3());
              const half = Math.max(size.x, size.y, size.z) * 0.72;
              camera.left = -half; camera.right = half;
              camera.top = half; camera.bottom = -half;
              camera.position.set(center.x + 6, center.y + 4, center.z + 10);
              camera.lookAt(center);
              camera.updateProjectionMatrix();
              renderer.render(scene, camera);
              scene.remove(g);

              // Composite on a biome-tinted square card so dark & light animals pop in MetaMask
              const grad = ctx.createRadialGradient(SIZE * 0.5, SIZE * 0.42, SIZE * 0.08, SIZE * 0.5, SIZE * 0.5, SIZE * 0.72);
              grad.addColorStop(0, '#FFF8EB');
              grad.addColorStop(0.55, bg1);
              grad.addColorStop(1, bg2);
              ctx.fillStyle = grad;
              ctx.fillRect(0, 0, SIZE, SIZE);

              // Subtle ground shadow ellipse under the animal
              ctx.fillStyle = 'rgba(27, 34, 51, 0.16)';
              ctx.beginPath();
              ctx.ellipse(SIZE * 0.5, SIZE * 0.80, SIZE * 0.28, SIZE * 0.065, 0, 0, Math.PI * 2);
              ctx.fill();

              // Draw the rendered 3D voxel animal
              ctx.drawImage(renderer.domElement, 0, -SIZE * 0.02, SIZE, SIZE);

              // Crisp biome accent frame + dark ink outer border
              ctx.strokeStyle = accent;
              ctx.lineWidth = 14;
              ctx.strokeRect(13, 13, SIZE - 26, SIZE - 26);
              ctx.strokeStyle = '#1B2233';
              ctx.lineWidth = 10;
              ctx.strokeRect(5, 5, SIZE - 10, SIZE - 10);

              results.push({ id: animal.id, dataUrl: outCanvas.toDataURL('image/png') });
            }
          }
          return results;
        };
        window.__ready = true;
      </script></body></html>`;
  const transformedHtml = await server.transformIndexHtml('/__gen_nft.html', rawHtml);
  await page.route(`${baseUrl}/__gen_nft.html`, (route) => {
    route.fulfill({ status: 200, contentType: 'text/html', body: transformedHtml });
  });

  await page.goto(`${baseUrl}/__gen_nft.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__ready === true, { timeout: 15000 });
  const results = await page.evaluate(() => window.__renderAll());

  let totalBytes = 0;
  for (const { id, dataUrl } of results) {
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const buf = Buffer.from(base64, 'base64');
    writeFileSync(join(outDir, `${id}.png`), buf);
    totalBytes += buf.length;
  }
  console.log(`Generated ${results.length} animal PNGs in public/nft-animals/ (${(totalBytes / 1024).toFixed(1)} KB total).`);
} finally {
  await browser.close();
  await server.close();
}
