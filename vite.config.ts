import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/chords/", // Deployed to yenzer.net/chords/
  plugins: [react()],
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false, // Disable source maps for production
    rollupOptions: {
      output: {
        manualChunks: {
          // Split VexFlow into separate chunks
          'vexflow-core': ['vexflow'],
          // Split React and DOM libraries
          'react-vendor': ['react', 'react-dom'],
        },
      },
    },
    // Increase chunk size warning limit for music notation library
    chunkSizeWarningLimit: 1200,
  },
});
