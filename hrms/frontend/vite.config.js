import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    noDiscovery: true,
    include: ['react', 'react-dom/client', 'firebase/app', 'firebase/auth', 'firebase/messaging'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const modulePath = id.replaceAll('\\', '/');
          if (modulePath.includes('/node_modules/firebase/') || modulePath.includes('/node_modules/@firebase/')) {
            return 'firebase';
          }
          if (modulePath.includes('/node_modules/react/')
            || modulePath.includes('/node_modules/react-dom/')
            || modulePath.includes('/node_modules/scheduler/')) {
            return 'react';
          }
          return undefined;
        },
      },
    },
  },
});
