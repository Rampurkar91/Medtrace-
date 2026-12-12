import { Router, type RequestHandler } from 'express';
import type { MedTraceDb } from '../db';
import type { AppConfig } from '../config';
import { profileRoutes } from './profile';
import { clinicalRoutes } from './clinical';
import { knowledgeRoutes } from './knowledge';

export interface AppLimiters {
  auth: RequestHandler;
  upload: RequestHandler;
  ai: RequestHandler;
}

export function protectedRouter(db: MedTraceDb, cfg: AppConfig, limiters: AppLimiters): Router {
  const router = Router();
  router.use(profileRoutes(db, cfg));
  router.use(clinicalRoutes(db, cfg, { upload: limiters.upload }));
  router.use(knowledgeRoutes(db, cfg, { ai: limiters.ai }));
  return router;
}
