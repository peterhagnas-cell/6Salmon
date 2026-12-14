import nodemailer from 'nodemailer';

/** Returns a mailer if SMTP is configured, otherwise null (the app then uses mailto:). */
export function createMailerFromEnv(env = process.env) {
  if (!env.SMTP_HOST || !env.SMTP_FROM) return null;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: String(env.SMTP_SECURE || '').toLowerCase() === 'true',
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return {
    async send({ to, subject, html, text, replyTo }) {
      await transport.sendMail({ from: env.SMTP_FROM, to, subject, html, text, replyTo });
    },
  };
}
