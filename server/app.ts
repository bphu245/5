import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';
import { normalizeBasePath } from '../shared/basePath.ts';
import { initDatabase, startAutoBackupScheduler } from './db.ts';
import { registerRoutes } from './routes.ts';

export interface CreateAppOptions {
  basePath?: string;
  distDir?: string;
  enableViteDev?: boolean;
  skipScheduler?: boolean;
}

export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  initDatabase();
  if (!options.skipScheduler) {
    startAutoBackupScheduler();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  const basePath = normalizeBasePath(options.basePath ?? process.env.BASE_PATH);
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = options.distDir ?? path.resolve(process.cwd(), 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  const shouldUseViteDev = options.enableViteDev ?? (!isProd || !fs.existsSync(distDir));

  const apiRouter = express.Router();
  registerRoutes(apiRouter);

  // API 404 fallback
  apiRouter.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // API error handler (ensures JSON error responses instead of HTML)
  apiRouter.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Lỗi xử lý yêu cầu trên máy chủ.';
    res.status(500).json({ error: message });
  });

  if (basePath) {
    // Support both ProxyPass /khaothi -> http://127.0.0.1:3000/khaothi and ProxyPass /khaothi -> http://127.0.0.1:3000
    app.use(basePath, apiRouter);
  }
  app.use('/', apiRouter);

  if (shouldUseViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const spaRouter = express.Router();
    spaRouter.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    spaRouter.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });

    if (basePath) {
      app.use(basePath, spaRouter);
    }
    app.use('/', spaRouter);
  }

  return app;
}
