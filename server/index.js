// Habrio API server. Serves the API under /api, uploaded photos under /uploads,
// and (after `npm run build`) the three web apps from client/dist.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pool } from './db.js';
import authRoutes from './routes/auth.js';
import residentRoutes from './routes/resident.js';
import assistantRoutes from './routes/assistant.js';
import adminRoutes from './routes/admin.js';
import sharedRoutes from './routes/shared.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, ai: config.aiLabel || 'fallback (no AI set up in .env)' });
});
app.use('/api/auth', authRoutes);
app.use('/api/resident', residentRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', sharedRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

fs.mkdirSync(config.uploadDir, { recursive: true });
app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d' }));

// The built web apps (resident, assistant, admin share one bundle with different routes)
if (fs.existsSync(path.join(config.clientDist, 'index.html'))) {
  app.use(express.static(config.clientDist));
  app.get(/^\/(?!api|uploads).*/, (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
} else {
  app.get('/', (_req, res) => res.send('Habrio API is running. Run `npm start` (or `npm run dev`) to also build and serve the web apps.'));
}

// Errors: known ones go back to the app as { error }, others are logged.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Photo is too large (max 8 MB)' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Check the terminal for details.' });
});

const server = app.listen(config.port, async () => {
  try {
    await pool.query('SELECT 1 FROM users LIMIT 1');
  } catch (err) {
    console.error('\n✗ Database problem:', err.message);
    console.error('  Did you run `npm run setup`? Is Postgres running?\n');
  }
  console.log(`\n  Habrio is running →  http://localhost:${config.port}`);
  console.log(`  AI: ${config.aiLabel || 'no VERTEX_PROJECT or GEMINI_API_KEY in .env, using simple keyword matching'}`);
  console.log(`  OTP: ${config.otpDevMode ? 'dev mode, code is always 123456' : 'live'}\n`);
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n✗ Port ${config.port} is already in use. Close the other Habrio window, or set PORT=3002 in .env.\n`);
    process.exit(1);
  }
  throw err;
});
