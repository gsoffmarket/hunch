import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The SDK spawns its encryption worker with `new URL(..., import.meta.url)`
// inside node_modules; excluding it from dev pre-bundling keeps that URL valid.
export default defineConfig({
  plugins: [react()],
  optimizeDeps: { exclude: ['@zama-fhe/sdk', '@fhevm/sdk'] },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
