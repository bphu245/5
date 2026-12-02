import 'dotenv/config';
import { createApp } from './server/app.ts';
import { DB_PATH } from './server/db.ts';
import { normalizeBasePath } from './shared/basePath.ts';

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const parsedPort = Number(process.env.PORT || 3000);
  const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const HOST = (process.env.HOST || '').trim() || (isProd ? '127.0.0.1' : '0.0.0.0');
  const basePath = normalizeBasePath(process.env.BASE_PATH);

  const app = await createApp({ basePath });

  const server = app.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(
      `Server listening on http://${displayHost}:${PORT}${basePath || '/'} (${isProd ? 'production' : 'development'})`
    );
    if (isProd) {
      console.log(`SQLite database: ${DB_PATH}`);
    }
  });

  // Keep SSE notification streams open past Node's default 5-minute request timeout
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

