import { defineConfig } from 'vite';

// Rapier's compat build inlines its WASM, so the bundle is large by design and
// there is no separate .wasm request that could fail to load.
export default defineConfig({ build: { target: 'es2022', chunkSizeWarningLimit: 6000 } });
