import { createApp } from './app.js';
import { createClaudeAI, DEFAULT_MODEL } from './ai/claude.js';
import { createMockAI } from './ai/mock.js';
import { createMailerFromEnv } from './lib/mailer.js';

const env = process.env;
const useDemo = env.DEMO_MODE === '1' || !(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
const ai = useDemo ? createMockAI() : createClaudeAI({ model: env.CLAUDE_MODEL || DEFAULT_MODEL });
let mailer = createMailerFromEnv(env);

if (mailer && !env.APP_ACCESS_CODE) {
  // Without an access code the endpoint would be an open mail relay.
  console.warn('[varning] SMTP är konfigurerat men APP_ACCESS_CODE saknas – e-post via servern är avstängd.');
  mailer = null;
}

const app = createApp({
  ai,
  mailer,
  accessCode: env.APP_ACCESS_CODE || '',
  rateLimit: { max: Number(env.RATE_LIMIT_MAX || 40), windowMs: 15 * 60_000 },
});

const port = Number(env.PORT || 3000);
app.listen(port, () => {
  console.log(`Byggkompis kör på http://localhost:${port} ${useDemo ? '(DEMOLÄGE – ingen API-nyckel)' : `(modell: ${ai.model})`}`);
});
