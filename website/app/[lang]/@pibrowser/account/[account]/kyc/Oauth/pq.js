// kyc/pq.js
// Client Node.js ke service pq-security (FastAPI, ML-KEM-768 + AES-256-GCM)
// yang sudah disiapkan di docker.yml: PQ_URL=http://pq-security:8000,
// diautentikasi dengan INTERNAL_TOKEN. Dipakai Oauth/Auth.js:
//   import { putSecretEnsureKey } from '../pq.js';
//
// PENTING — baca sebelum pakai (lihat Document.md, tinjauan Fase 1,
// 10 Nov 2026): service pq-security ITU SENDIRI tidak ada di repo ini.
// docker.yml membangun image dari ./services/pq-security, tapi folder itu
// tidak ditemukan di mana pun di cabang Tsukimarf-patch-2 (sudah dicek
// repo-wide — tidak ada app FastAPI nyata, cuma dua file crypto murni yang
// menyebut "FastAPI" di komentar: miningweb3/quantum_security.py dan
// payment/quantum-scurity.py, keduanya library, bukan service HTTP).
//
// File ini membangun separuh yang BISA dibangun dari sisi Node: pemanggil
// HTTP + logika "ensure key lalu simpan secret" yang menyentuh pq_keys dan
// account_secrets (lewat db.js). Private key PQ tidak pernah ada di sisi
// Node — itu memang desainnya (lihat kms.py: kms_ref cuma referensi).
// Supaya putSecretEnsureKey() benar-benar bisa jalan, service pq-security
// masih harus dibangun sesuai kontrak endpoint yang didokumentasikan di
// bawah (pqGenerateKeypair/pqEncrypt/pqDecrypt). Sampai itu ada, pemanggilan
// fungsi ini akan gagal dengan error "pq-security tidak bisa dihubungi" —
// itu kegagalan yang diharapkan (fail loudly), bukan bug di file ini.

import crypto from 'node:crypto';
import { query, withTransaction } from './db.js';

const PQ_URL = process.env.PQ_URL;
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN;
const PQ_ALGORITHM = process.env.PQ_ALGORITHM || 'ML-KEM-768';
const PQ_TIMEOUT_MS = Number(process.env.PQ_TIMEOUT_MS || 5000);

if (!PQ_URL) {
  throw new Error(
    "PQ_URL belum diset. Isi .env (lihat docker.yml, service \"api\": " +
      'PQ_URL=http://pq-security:8000).'
  );
}
if (!INTERNAL_TOKEN) {
  throw new Error(
    "INTERNAL_TOKEN belum diset. Harus sama dengan INTERNAL_TOKEN yang " +
      'dipakai service pq-security (lihat docker.yml, Readme.md).'
  );
}

// Dipakai juga di Db.py (BLIND_KEY) untuk pencarian exact-match tanpa
// mendekripsi. Opsional di sini: kalau belum diset, findAccountBySecret()
// menolak jalan, tapi putSecretEnsureKey() tetap bisa (blind_index jadi NULL,
// sama seperti kolom account_secrets.blind_index yang nullable di schema.sql).
const BLIND_INDEX_KEY = process.env.BLIND_INDEX_KEY
  ? Buffer.from(process.env.BLIND_INDEX_KEY, 'utf8')
  : null;

// ---------------------------------------------------------------------------
// HTTP client ke pq-security. Kontrak endpoint di bawah BELUM diimplementasi
// oleh service manapun di repo ini — ini spesifikasi yang harus dipenuhi
// saat services/pq-security dibangun.
// ---------------------------------------------------------------------------

async function pqFetch(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PQ_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${PQ_URL}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${INTERNAL_TOKEN}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`pq-security timeout setelah ${PQ_TIMEOUT_MS}ms: POST ${path}`);
    }
    throw new Error(`pq-security tidak bisa dihubungi di ${PQ_URL}${path}: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`pq-security ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/**
 * Kontrak yang diharapkan:
 *   POST {PQ_URL}/v1/keys/generate
 *   headers: Authorization: Bearer <INTERNAL_TOKEN>
 *   body: { algorithm }
 *   -> 200 { publicKey: base64, kmsRef: string, algorithm: string }
 * Private key TIDAK PERNAH keluar dari pq-security; kms_ref cuma referensi
 * yang disimpan apa adanya di pq_keys.kms_ref (sama seperti kms.py di sisi
 * Python: put() mengembalikan ref, bukan kuncinya).
 */
async function pqGenerateKeypair(algorithm = PQ_ALGORITHM) {
  const res = await pqFetch('/v1/keys/generate', { algorithm });
  if (!res.publicKey || !res.kmsRef) {
    throw new Error('pq-security: respons /v1/keys/generate tidak lengkap');
  }
  return {
    publicKey: Buffer.from(res.publicKey, 'base64'),
    kmsRef: res.kmsRef,
    algorithm: res.algorithm || algorithm,
  };
}

/**
 * Kontrak yang diharapkan:
 *   POST {PQ_URL}/v1/secrets/encrypt
 *   body: { publicKey: base64, plaintext: base64 }
 *   -> 200 { kemCt: base64, nonce: base64, data: base64 }
 * (KEM-encapsulate dengan publicKey, lalu AES-256-GCM encrypt plaintext
 * dengan shared secret hasil encapsulate — persis pola encrypt_field() yang
 * dipanggil Db.py, hanya di sini lewat HTTP, bukan import langsung.)
 */
async function pqEncrypt(publicKey, plaintext) {
  const res = await pqFetch('/v1/secrets/encrypt', {
    publicKey: publicKey.toString('base64'),
    plaintext: Buffer.from(plaintext, 'utf8').toString('base64'),
  });
  if (!res.kemCt || !res.nonce || !res.data) {
    throw new Error('pq-security: respons /v1/secrets/encrypt tidak lengkap');
  }
  return {
    kemCt: Buffer.from(res.kemCt, 'base64'),
    nonce: Buffer.from(res.nonce, 'base64'),
    data: Buffer.from(res.data, 'base64'),
  };
}

/**
 * Kontrak yang diharapkan:
 *   POST {PQ_URL}/v1/secrets/decrypt
 *   body: { kmsRef, kemCt: base64, nonce: base64, data: base64 }
 *   -> 200 { plaintext: base64 }
 * pq-security yang mengambil secret key dari kms_ref (lewat kms.py atau
 * penggantinya di produksi — Vault/KMS) dan melakukan decapsulate+decrypt;
 * Node tidak pernah menyentuh secret key.
 */
async function pqDecrypt(kmsRef, { kemCt, nonce, data }) {
  const res = await pqFetch('/v1/secrets/decrypt', {
    kmsRef,
    kemCt: kemCt.toString('base64'),
    nonce: nonce.toString('base64'),
    data: data.toString('base64'),
  });
  if (!res.plaintext) {
    throw new Error('pq-security: respons /v1/secrets/decrypt tidak lengkap');
  }
  return Buffer.from(res.plaintext, 'base64').toString('utf8');
}

function blindIndex(value) {
  if (!BLIND_INDEX_KEY) return null;
  // HMAC deterministik supaya bisa dicari exact-match tanpa mendekripsi —
  // sama seperti blind_index() di Db.py (Python), supaya kedua sisi
  // menghasilkan nilai yang identik untuk field yang sama.
  return crypto.createHmac('sha256', BLIND_INDEX_KEY).update(value.toLowerCase()).digest();
}

// ---------------------------------------------------------------------------
// Lapisan database (pq_keys / account_secrets), mirror dari Db.py tapi
// digabung: Python memisahkan create_key() (harus dipanggil manual) dan
// save_secret() (melempar error kalau belum ada kunci aktif). Di sini
// keduanya digabung jadi satu "ensure" supaya cocok dengan nama yang sudah
// dipakai Auth.js: putSecretEnsureKey.
// ---------------------------------------------------------------------------

/**
 * Pastikan account_id punya kunci PQ aktif. Kalau belum ada, generate lewat
 * pq-security dan simpan — kunci lama (kalau ada) ditandai 'rotated',
 * persis seperti Db.py:create_key.
 *
 * Catatan race condition: dua request paralel untuk account yang sama tanpa
 * kunci aktif bisa sama-sama menghitung version berikutnya lalu bentrok di
 * constraint UNIQUE NULLS NOT DISTINCT (account_id, version) milik pq_keys.
 * Itu by design (gagal jelas lewat unique-violation, bisa di-retry oleh
 * pemanggil) — bukan ditangkap diam-diam di sini.
 *
 * @param {string} accountId
 * @returns {Promise<{ id: string, publicKey: Buffer }>}
 */
async function ensureActiveKey(accountId) {
  const existing = await query(
    `SELECT id, public_key FROM pq_keys
     WHERE account_id = $1 AND status = 'active'
     ORDER BY version DESC LIMIT 1`,
    [accountId]
  );
  if (existing.rows[0]) {
    return { id: existing.rows[0].id, publicKey: existing.rows[0].public_key };
  }

  const { publicKey, kmsRef, algorithm } = await pqGenerateKeypair();

  return withTransaction(async (client) => {
    const { rows: verRows } = await client.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
       FROM pq_keys WHERE account_id = $1`,
      [accountId]
    );
    const version = verRows[0].next_version;

    await client.query(
      `UPDATE pq_keys SET status = 'rotated'
       WHERE account_id = $1 AND status = 'active'`,
      [accountId]
    );

    const { rows } = await client.query(
      `INSERT INTO pq_keys (account_id, algorithm, version, public_key, kms_ref)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, public_key`,
      [accountId, algorithm, version, publicKey, kmsRef]
    );

    return { id: rows[0].id, publicKey: rows[0].public_key };
  });
}

/**
 * Enkripsi `value` dengan kunci PQ aktif akun (bikin kunci dulu kalau belum
 * ada), lalu simpan/replace di account_secrets — mirror Db.py:save_secret,
 * termasuk ON CONFLICT (account_id, field_name) DO UPDATE yang sama.
 *
 * Dipanggil Oauth/Auth.js dua kali per login OAuth:
 *   putSecretEnsureKey(accountId, `oauth_access_token:${provider}`, token.access_token)
 *   putSecretEnsureKey(accountId, `oauth_refresh_token:${provider}`, token.refresh_token)
 *
 * @param {string} accountId
 * @param {string} field
 * @param {string} value
 * @returns {Promise<void>}
 */
export async function putSecretEnsureKey(accountId, field, value) {
  const key = await ensureActiveKey(accountId);
  const blob = await pqEncrypt(key.publicKey, value);
  const index = blindIndex(value);

  await query(
    `INSERT INTO account_secrets
       (account_id, pq_key_id, field_name, kem_ct, nonce, data, blind_index)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (account_id, field_name) DO UPDATE
       SET pq_key_id = EXCLUDED.pq_key_id,
           kem_ct = EXCLUDED.kem_ct,
           nonce = EXCLUDED.nonce,
           data = EXCLUDED.data,
           blind_index = EXCLUDED.blind_index`,
    // updated_at TIDAK diset manual di sini — trg_secrets_updated (schema.sql)
    // sudah mengisinya lewat trigger BEFORE UPDATE, sama seperti perilaku
    // yang diandalkan Db.py.
    [accountId, key.id, field, blob.kemCt, blob.nonce, blob.data, index]
  );
}

/**
 * Pasangan baca untuk putSecretEnsureKey — mirror Db.py:read_secret, lewat
 * HTTP ke pq-security untuk dekripsinya (bukan di proses Node). Belum
 * dipanggil dari Auth.js/kyc.js saat ini, disediakan untuk fitur berikutnya
 * yang perlu membaca token OAuth tersimpan.
 *
 * @param {string} accountId
 * @param {string} field
 * @returns {Promise<string|null>}
 */
export async function getSecret(accountId, field) {
  const { rows } = await query(
    `SELECT s.kem_ct, s.nonce, s.data, k.kms_ref
     FROM account_secrets s
     JOIN pq_keys k ON k.id = s.pq_key_id
     WHERE s.account_id = $1 AND s.field_name = $2`,
    [accountId, field]
  );
  if (!rows[0]) return null;
  const row = rows[0];
  return pqDecrypt(row.kms_ref, {
    kemCt: Buffer.from(row.kem_ct),
    nonce: Buffer.from(row.nonce),
    data: Buffer.from(row.data),
  });
}

/**
 * Cari account_id lewat blind index (exact-match tanpa dekripsi) — mirror
 * Db.py:find_account_by_secret. Butuh BLIND_INDEX_KEY terisi.
 *
 * @param {string} field
 * @param {string} value
 * @returns {Promise<string|null>}
 */
export async function findAccountBySecret(field, value) {
  const index = blindIndex(value);
  if (!index) {
    throw new Error('BLIND_INDEX_KEY belum diset — tidak bisa cari exact-match.');
  }
  const { rows } = await query(
    `SELECT account_id FROM account_secrets WHERE field_name = $1 AND blind_index = $2`,
    [field, index]
  );
  return rows[0]?.account_id ?? null;
}
