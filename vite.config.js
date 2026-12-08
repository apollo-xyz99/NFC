import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          supabase: ['@supabase/supabase-js'],
          three: ['three', '@react-three/fiber', '@react-three/drei'],
          xlsx: ['xlsx'],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    watch: {
      ignored: ['**/graphify-out/**', '**/legacy/**'],
    },
  },
});
