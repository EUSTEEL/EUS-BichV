import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-three': ['three', '@react-three/fiber', '@react-three/drei'],
          'vendor-pdf': ['jspdf'],
          'vendor-dxf': ['@tarikjabiri/dxf'],
          'assets-fonts': ['./src/assets/fonts/robotoFontData.ts'],
        },
      },
    },
  },
});
