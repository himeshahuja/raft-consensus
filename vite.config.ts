import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served from https://himeshahuja.github.io/raft-consensus/
export default defineConfig({
  base: '/raft-consensus/',
  plugins: [react()],
});
