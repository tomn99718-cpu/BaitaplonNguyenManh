import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import fs from 'node:fs';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'serve-app-html-in-dev',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === '/' || req.url?.startsWith('/?') || req.url?.startsWith('/#')) {
            req.url = req.url.replace('/', '/app.html');
          }
          next();
        });
      },
      closeBundle() {
        const builtFile = path.resolve(process.cwd(), 'dist/app.html');
        const distIndex = path.resolve(process.cwd(), 'dist/index.html');
        const rootIndex = path.resolve(process.cwd(), 'index.html');
        if (fs.existsSync(builtFile)) {
          fs.copyFileSync(builtFile, distIndex);
          fs.copyFileSync(builtFile, rootIndex);
          fs.unlinkSync(builtFile);
        }
      }
    },
    viteSingleFile()
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    assetsInlineLimit: 100000000,
    rollupOptions: {
      input: path.resolve(process.cwd(), 'app.html')
    }
  },
  server: {
    port: 5173,
    host: true
  }
});
