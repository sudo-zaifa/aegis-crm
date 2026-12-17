import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './lib/config.js';
import { initDb, one, dbInfo } from './lib/db.js';
import { errorHandler } from './lib/http.js';
import authRoutes from './routes/auth.js';
import crmRoutes from './routes/crm.js';
import aiRoutes from './routes/ai.js';
import workspaceRoutes, { runRetention } from './routes/workspace.js';
import providerRoutes from './routes/provider.js';

// Call `await initDb()` before createApp().
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'aegis-crm', database: dbInfo().kind, time: new Date().toISOString() }));
  app.use('/api/auth', authRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/workspace', workspaceRoutes);
  app.use('/api/provider', providerRoutes);
  app.use('/api', crmRoutes);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  const dist = path.join(config.root, 'web', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  await initDb();
  console.log(`Database: ${dbInfo().label}`);
  if (!await one('SELECT 1 FROM provider_admins LIMIT 1')) {
    const { seed } = await import('./seed.js');
    await seed();
  }
  await runRetention();
  setInterval(runRetention, 60 * 60_000).unref();
  if (config.isProd && !config.databaseUrl) console.warn('[warn] Using SQLite. On hosts with ephemeral disks (e.g. Render free) data resets on redeploy — set DATABASE_URL to a Postgres/Supabase URL.');
  createApp().listen(config.port, () => console.log(`Aegis CRM listening on http://localhost:${config.port}`));
}
