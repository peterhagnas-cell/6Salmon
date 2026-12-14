import path from 'node:path';
import { createApp } from './app.js';
import { createClaudeAI, DEFAULT_MODEL } from './ai/claude.js';
import { createMockAI } from './ai/mock.js';
import { createMailerFromEnv } from './lib/mailer.js';
import { createShareStore } from './lib/shares.js';

const env = process.env;
const useDemo = env.DEMO_MODE === '1' || !(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
const ai = useDemo ? createMockAI() : createClaudeAI({ model: env.CLAUDE_MODEL || DEFAULT_MODEL });

let mailer = createMailerFromEnv(env);
if (mailer && !env.APP_ACCESS_CODE) {
  // Without an access code the endpoint would be an open mail relay.
  console.warn('[varning] SMTP är konfigurerat men APP_ACCESS_CODE saknas – e-post via servern är avstängd.');
  mailer = null;
}

const dataDir = env.DATA_DIR || path.join(process.cwd(), 'data');
const shares = createShareStore({
  file: path.join(dataDir, 'byggkompis.sqlite'),
  retentionDays: Number(env.RETENTION_DAYS || 365),
});
const purge = () => { const n = shares.purgeOld(); if (n) console.log(`[gallring] tog bort ${n} gamla delningar`); };
purge();
setInterval(purge, 24 * 3600_000).unref();

const app = createApp({
  ai,
  shares,
  mailer,
  accessCode: env.APP_ACCESS_CODE || '',
  publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
  rateLimit: { max: Number(env.RATE_LIMIT_MAX || 40), windowMs: 15 * 60_000 },
});

const port = Number(env.PORT || 3000);
app.listen(port, () => {
  console.log(`Byggkompis kör på http://localhost:${port} ${useDemo ? '(DEMOLÄGE – ingen API-nyckel)' : `(modell: ${ai.model})`} · data: ${dataDir}`);
});
