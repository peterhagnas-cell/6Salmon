// Shared documents (offert / ÄTA) that a customer opens via a secret link and
// approves with a signature. Stored in SQLite (built into Node 22).
//
// - token:     long random value in the customer's link (/s/<token>)
// - ownerKey:  secret kept by the tradesperson's app to read status/withdraw;
//              only its SHA-256 hash is stored
// - docHash:   SHA-256 of the exact document the customer saw and signed
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');
const nowIso = () => new Date().toISOString();

export function createShareStore({ file = ':memory:', retentionDays = 365 } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY,
      token TEXT UNIQUE NOT NULL,
      owner_hash TEXT NOT NULL,
      kind TEXT NOT NULL,
      document TEXT NOT NULL,
      doc_hash TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      viewed_at TEXT,
      decided_at TEXT,
      response TEXT
    );
    CREATE INDEX IF NOT EXISTS shares_created ON shares(created_at);
  `);

  const q = {
    insert: db.prepare(`INSERT INTO shares (id, token, owner_hash, kind, document, doc_hash, status, created_at, expires_at)
                        VALUES (?, ?, ?, ?, ?, ?, 'sent', ?, ?)`),
    byId: db.prepare('SELECT * FROM shares WHERE id = ?'),
    byToken: db.prepare('SELECT * FROM shares WHERE token = ?'),
    viewed: db.prepare("UPDATE shares SET viewed_at = ?, status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END WHERE id = ? AND viewed_at IS NULL"),
    decide: db.prepare("UPDATE shares SET status = ?, decided_at = ?, response = ? WHERE id = ? AND status IN ('sent', 'viewed')"),
    withdraw: db.prepare("UPDATE shares SET status = 'withdrawn', decided_at = ? WHERE id = ? AND status IN ('sent', 'viewed')"),
    purge: db.prepare('DELETE FROM shares WHERE created_at < ?'),
  };

  const isExpired = (row) => Boolean(row.expires_at) && new Date(row.expires_at) < new Date();
  const ownerOk = (row, ownerKey) => {
    if (!row || !ownerKey) return false;
    const a = Buffer.from(row.owner_hash); const b = Buffer.from(sha256(String(ownerKey)));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const effectiveStatus = (row) => (['sent', 'viewed'].includes(row.status) && isExpired(row) ? 'expired' : row.status);

  return {
    create({ kind, document, expiresAt = null }) {
      const id = random(9);
      const token = random(24);
      const ownerKey = random(24);
      const json = JSON.stringify(document);
      const docHash = sha256(json);
      q.insert.run(id, token, sha256(ownerKey), kind, json, docHash, nowIso(), expiresAt);
      return { id, token, ownerKey, docHash };
    },

    /** Status for the tradesperson (requires owner key). Returns null if not found / wrong key. */
    ownerView(id, ownerKey) {
      const row = q.byId.get(id);
      if (!ownerOk(row, ownerKey)) return null;
      return {
        id: row.id, kind: row.kind, status: effectiveStatus(row), docHash: row.doc_hash,
        createdAt: row.created_at, viewedAt: row.viewed_at, decidedAt: row.decided_at,
        response: row.response ? JSON.parse(row.response) : null,
      };
    },

    withdraw(id, ownerKey) {
      const row = q.byId.get(id);
      if (!ownerOk(row, ownerKey)) return null;
      q.withdraw.run(nowIso(), id);
      return this.ownerView(id, ownerKey);
    },

    /** What the customer sees. Never includes the response's personal data. */
    publicView(token, { markViewed = true } = {}) {
      const row = q.byToken.get(token);
      if (!row) return null;
      if (markViewed) q.viewed.run(nowIso(), row.id);
      const response = row.response ? JSON.parse(row.response) : null;
      return {
        kind: row.kind, status: effectiveStatus(row), docHash: row.doc_hash, expiresAt: row.expires_at,
        document: JSON.parse(row.document),
        decidedAt: row.decided_at,
        signerName: response?.signerName || null,
      };
    },

    /** Record approve/decline. Returns {ok, status, row} or {ok:false, reason}. */
    decide(token, decision, response) {
      const row = q.byToken.get(token);
      if (!row) return { ok: false, reason: 'not_found' };
      const status = effectiveStatus(row);
      if (!['sent', 'viewed'].includes(status)) return { ok: false, reason: status };
      const decidedAt = nowIso();
      const full = { ...response, decidedAt, docHash: row.doc_hash };
      const r = q.decide.run(decision, decidedAt, JSON.stringify(full), row.id);
      if (r.changes !== 1) return { ok: false, reason: 'already_decided' };
      return { ok: true, status: decision, decidedAt, docHash: row.doc_hash, kind: row.kind, document: JSON.parse(row.document) };
    },

    /** Delete shares older than the retention period (personal data minimisation). */
    purgeOld() {
      const cutoff = new Date(Date.now() - retentionDays * 86400_000).toISOString();
      return Number(q.purge.run(cutoff).changes);
    },

    close() { db.close(); },
  };
}
