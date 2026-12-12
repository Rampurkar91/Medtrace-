import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config, withConfig, type AppConfig } from './config';
import { createDatabase, tableNames, type MedTraceDb } from './db';
import { seedDatabase } from './seed';
import { authRouter } from './auth';
import { authenticate, errorHandler, rateLimiters } from './middleware';
import { protectedRouter } from './routes';
import { ROLE_DEFINITIONS } from './roles';
import { getOcrStatus } from './ocr';
import { getAiStatus } from './ai';
import { getSmsStatus } from './sms';

export interface CreateAppOptions {
  config?: Partial<AppConfig>;
  serveClient?: boolean;
  seed?: boolean;
}

export interface MedTraceApp {
  app: Express;
  db: MedTraceDb;
  config: AppConfig;
}

export function createApp(options: CreateAppOptions = {}): MedTraceApp {
  const cfg = withConfig(options.config || {});
  fs.mkdirSync(cfg.uploadDir, { recursive: true });
  const db = createDatabase(cfg);
  if (options.seed !== false) seedDatabase(db, cfg);
  const limiters = rateLimiters(cfg);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const allowedOrigins = cfg.corsOrigins;
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('Origin is not permitted by CORS configuration.'));
    },
    credentials: true,
  }));

  // frameguard is disabled so the Arena/Vercel preview can embed the app in an iframe.
  app.use(helmet({
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        formAction: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'", ...allowedOrigins],
      },
    },
  }));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'MedTrace API',
      environment: cfg.nodeEnv,
      database: 'SQLite',
      tables: tableNames(db).length,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/config', (_req, res) => {
    const integrations = db.prepare('SELECT service,label,status,configured FROM integration_status ORDER BY service').all();
    res.json({
      name: 'MedTrace',
      fullName: 'Medication Intelligence & Polypharmacy Conflict Detection Platform',
      tagline: 'Medication Intelligence. Evidence You Can Trace.',
      institution: 'Vishwakarma Institute of Technology (VIT), Pune',
      academicPrototype: true,
      languages: [
        { code: 'en', label: 'English', native: 'English' },
        { code: 'hi', label: 'Hindi', native: 'हिंदी' },
        { code: 'mr', label: 'Marathi', native: 'मराठी' },
      ],
      roles: ROLE_DEFINITIONS,
      demoLoginEnabled: cfg.enableDemoLogin,
      integrations,
      ocr: getOcrStatus(cfg),
      ai: { provider: cfg.aiProvider, toolCount: getAiStatus(cfg).toolCount, externalLlmUsed: false, clinicallyVerified: false },
      sms: getSmsStatus(cfg),
      safetyNotice: 'Academic decision-support prototype. No matching reference record establishes safety. Professional review is required for medical decisions.',
      dataNotice: 'Medicine and interaction datasets bundled with the repository are labelled demonstration subsets.',
    });
  });

  app.use('/api/auth', authRouter(db, cfg, limiters.auth));
  app.use('/api', authenticate(db, cfg), protectedRouter(db, cfg, limiters));

  const clientIndex = path.join(cfg.clientDistPath, 'index.html');
  if (options.serveClient && fs.existsSync(clientIndex)) {
    app.use(express.static(cfg.clientDistPath, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(clientIndex);
      return next();
    });
  }

  app.use((req, res) => res.status(404).json({ error: 'Endpoint not found.', path: req.path }));
  app.use(errorHandler(cfg));

  return { app, db, config: cfg };
}

export function startServer(options: CreateAppOptions = {}) {
  const { app, db, config: cfg } = createApp({ ...options, serveClient: true });
  const server = app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`MedTrace API listening on 0.0.0.0:${cfg.port} (${cfg.nodeEnv})`);
    console.log(`SQLite: ${cfg.databasePath}`);
    console.log(`Uploads: ${cfg.uploadDir}`);
  });
  const shutdown = () => {
    server.close(() => {
      try { db.close(); } catch { /* already closed */ }
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return { app, db, config: cfg, server };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) startServer();

export { config };
