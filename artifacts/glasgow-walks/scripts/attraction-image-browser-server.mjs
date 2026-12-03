import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const server = await createServer({ configFile: false, root, cacheDir: resolve(root, 'node_modules/.vite-image-tests'),
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://supabase.fixture.invalid'), 'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_fixture') },
  resolve: { alias: { '@': resolve(root, 'src') } }, optimizeDeps: { entries: ['tests/attraction-image/index.html'] },
  plugins: [react()], server: { host: '127.0.0.1', port: 4196, strictPort: true } });
await server.listen();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await server.close(); process.exit(0); });
