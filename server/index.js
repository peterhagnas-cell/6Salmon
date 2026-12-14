import path from 'node:path';
import { createApp } from './app.js';
import { createClaudeAI } from './ai/claude.js';
import { createMockAI } from './ai/mock.js';
import { createMailerFromEnv } from './lib/mailer.js';
import { createShareStore } from './lib/shares.js';
import { createBankIdFromEnv } from './lib/bankid.js';

const env = process.env;
const useDemo = env.DEMO_MODE === '1' || !(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
const ai = useDemo ? createMockAI() : createClaudeAI({
  models: {
    analyze: env.CLAUDE_MODEL_ANALYZE || env.CLAUDE_MODEL,
    ata: env.CLAUDE_MODEL_ATA || env.CLAUDE_MODEL,
    escalate: env.CLAUDE_MODEL_ESCALATE, // 'none' turns the retry off
  },
});

let mailer = createMailerFromEnv(env);
if (mailer && !env.APP_ACCESS_CODE) {
  // Without an access code the endpoint would be an open mail relay.
  console.warn('[varning] SMTP är konfigurerat men APP_ACCESS_CODE saknas – e-post via servern är avstängd.');
  mailer = null;
}

const bankid = createBankIdFromEnv(env);
if (bankid?.demo) console.warn('[varning] BANKID_DEMO=1: BankID är simulerat. Underskrifterna har inget juridiskt värde.');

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
  bankid,
  allowDrawnSignature: env.ALLOW_DRAWN_SIGNATURE !== '0',
});

const port = Number(env.PORT || 3000);
app.listen(port, () => {
  console.log(`Byggkompis kör på http://localhost:${port} ${useDemo ? '(DEMOLÄGE – ingen API-nyckel)' : `(modeller: kalkyl ${ai.models.analyze}, ÄTA ${ai.models.ata}, reserv ${ai.models.escalate || 'ingen'})`} · BankID: ${bankid ? (bankid.demo ? 'demo' : 'på') : 'av'} · data: ${dataDir}`);
});
