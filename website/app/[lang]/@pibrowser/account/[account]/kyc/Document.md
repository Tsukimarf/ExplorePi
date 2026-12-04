# Roadmap — crypto-app-backend (ExplorePi)

Terakhir diperbarui: 3 Des 2026

**Legenda:** `[x]` selesai dan teruji · `[~]` sudah ditulis tapi BELUM dijalankan/diverifikasi
di lingkungan nyata · `[ ]` belum dikerjakan

## Ringkasan status

| Area | Status |
|---|---|
| Database (PostgreSQL, 5 migrasi) | Sintaks valid (diparse dengan parser PostgreSQL); belum dijalankan ke Postgres sungguhan |
| API Node.js (modul KYC/OAuth) | Rute `Auth.js`/`kyc.js` ditulis lengkap; `db.js` (10 Nov) dan `pq.js` (3 Des) sudah dibuat, tapi **masih tidak bisa jalan sampai ujung** — `middleware/auth.js` belum ada, `oauth-config.js` yang diimpor sebenarnya bernama `config.js`, dan `pq.js` sendiri cuma separuh: dia memanggil service HTTP `pq-security` yang **tidak ada di mana pun di repo** (lihat tinjauan Fase 1) |
| Service Python (PQ) | 40 test lulus, 2 file dilewati karena liboqs tidak ada di mesin uji |
| Worker Go | Test ditulis, belum pernah dikompilasi/dijalankan |
| Docker compose + e2e + CI | Ditulis, belum pernah dijalankan |
| Produksi | **Belum siap** (lihat Fase 3 dan 6) |

---

## Fase 0 — Fondasi

**Tinjauan lapangan — 10 Nov 2026** (baru dimasukkan ke dokumen ini
3 Des 2026; sempat tertulis di percakapan sebelumnya tapi belum pernah
benar-benar masuk ke `Document.md` sampai sekarang). Dibaca langsung tiap
file di folder ini dan dibandingkan dengan apa yang diklaim roadmap lama
("Fondasi (selesai)", semua `[x]`).

- **Seluruh backend nyasar ke dalam rute frontend.** `Readme.md`
  menggambarkan struktur `crypto-app-backend/` dengan `api/`,
  `services/go-worker/`, `services/pq-security/`, `db/schema.sql`, dan
  `docker-compose.yml` di root-nya sendiri. Kenyataannya semua file itu
  (`schema.sql`, `Db.py`, `kms.py`, `main.go`, `docker.yml`, `db.js`,
  `pq.js`, dll.) duduk rata di dalam rute halaman
  `.../account/[account]/kyc/` di aplikasi Next.js, bukan di repo/folder
  backend terpisah seperti yang digambarkan Readme.
- **`docker.yml`, bukan `docker-compose.yml`** — `docker compose up` tanpa
  `-f docker.yml` tidak akan menemukannya. File itu menunjuk ke `./api`,
  `./services/pq-security`, `./services/go-worker`, `./db/schema.sql` — tak
  satu pun path itu ada relatif terhadap lokasi file ini sekarang.
- **Penamaan migrasi tidak cocok dengan `migrate.sh`.** `migrate.sh`
  menjalankan `/db/migrations/*.sql` berurutan dengan pola nama
  `NNN_*.sql`. Yang ada di sini: `002roles.sql` (tanpa underscore),
  `Oauth/003 oauth sessions.sql` (ada spasi di nama file), `Oauth/004kyc.sql`.
  Tidak ada `001` maupun `005` di folder ini — klaim "5 migrasi" di
  ringkasan lama tidak akurat.
- **CI dan e2e ada di lokasi yang tidak akan pernah dijalankan otomatis.**
  `Oauth/ci.yml` perlu berada di `.github/workflows/ci.yml` di root repo
  supaya GitHub Actions membacanya. `Oauth/E2e.sh` juga bukan di
  `test/e2e.sh` seperti yang dirujuk `ci.yml` sendiri dan `Oauth/Readme.md`.
- **Tidak ada `.env.example`** di folder ini (dicek ulang 3 Des 2026, masih
  tidak ada) meski `Readme.md` dan `docker.yml` mengasumsikan file itu ada
  untuk `POSTGRES_PASSWORD`, `BLIND_INDEX_KEY`, `INTERNAL_TOKEN`.

Dampaknya ke status di bawah: "ditulis" tidak sama dengan "struktur folder
dan path-nya benar". Item-item Fase 0 diturunkan dari `[x]` ke `[~]` sampai
struktur foldernya diselaraskan dengan apa yang sebenarnya dibutuhkan
`docker.yml`/`migrate.sh`/`ci.yml`, bukan cuma kontennya ditulis.

- [~] Schema database + migrasi bertahap — isinya ada (`schema.sql`,
      `002roles.sql`, `Oauth/003 oauth sessions.sql`, `Oauth/004kyc.sql`)
      tapi penamaan file tidak ikut pola `NNN_*.sql` yang dibutuhkan
      `migrate.sh`, dan tidak lengkap 001–005 di folder ini
- [x] Config PostgreSQL (`sql.conf`, `.conf`) dan user aplikasi hak-minimum
- [~] API Node.js: akun, profil, bookmark, secrets, OAuth, KYC, lisensi —
      lihat tinjauan Fase 1 untuk status rinci per modul
- [~] Service Python: enkripsi post-quantum (`Db.py`, `kms.py`) + lisensi
      bertanda tangan — `Db.py` sendiri tidak bisa diimpor (`from .crypto
      import ...` tanpa `crypto.py`/`__init__.py` pendamping di folder ini)
- [~] Worker Go (`main.go`): cleanup sesi/riwayat, rekonsiliasi transaksi —
      kemungkinan terkompilasi sendiri, tapi test yang pernah disebut
      (`internal/status_test.go`) tidak ada di folder ini untuk diverifikasi
- [~] docker.yml (db, pq-security, api, worker) — ditulis, tapi lihat 2 poin
      di atas (nama file, path service) sebelum ini bisa `docker compose up`

## Fase 1 — Autentikasi & akses

**Tinjauan file — 10 Nov 2026.** Dicek langsung terhadap kode di cabang
`Tsukimarf-patch-2`, folder
`website/app/[lang]/@pibrowser/account/[account]/kyc/Oauth/`, dan dicari
ulang ke **seluruh branch** (bukan cuma folder ini) untuk memastikan
dependensinya benar-benar tidak ada di mana pun, bukan cuma salah lokasi.

| File dipakai | Diimpor oleh | Status |
|---|---|---|
| `../db.js` | `Oauth/Auth.js`, `Oauth/kyc.js` | **Dibuat 10 Nov 2026** → `kyc/db.js` (pool `pg` + helper `query()`, transaksi via `withTransaction()`, listener `pool.on('error', ...)` supaya client idle yang gagal tidak meng-crash proses). Sebelumnya tidak ada di seluruh repo — yang ada cuma `Db.js` (huruf besar) di dua modul lain yang tidak berhubungan |
| `../pq.js` | `Oauth/Auth.js` (fungsi `putSecretEnsureKey`) | **Dibuat 3 Des 2026** → `kyc/pq.js`. Tapi ini client HTTP ke service `pq-security` (`PQ_URL`, lihat `docker.yml`) — service-nya SENDIRI **tidak ada di mana pun di repo** (dicek repo-wide: tidak ada app FastAPI nyata, cuma dua file crypto library yang menyebut "FastAPI" di komentar). Jadi `putSecretEnsureKey()` sekarang sudah lengkap logikanya (dites dengan fetch/db yang di-mock — lihat catatan di bawah) tapi akan gagal dengan "pq-security tidak bisa dihubungi" sampai `services/pq-security` benar-benar dibangun sesuai kontrak endpoint yang didokumentasikan di dalam `pq.js` |
| `../oauth-config.js` | `Oauth/Auth.js` (fungsi `oauthConfig`) | **Tidak ada.** File yang isinya cocok (fungsi `oauthConfig`) justru bernama `Oauth/config.js` — beda nama, jadi import ini tetap gagal resolve sekalipun folder `Oauth/` sudah benar |
| `../middleware/auth.js` | `Oauth/kyc.js` (via `requireAuth`, dipakai juga di Fase 4) | **Tidak ada folder `middleware/` di dalam `kyc/`.** Satu-satunya `middleware.js` di repo ini ada di `website/middleware.js` (Next.js root middleware, beda fungsi — itu middleware routing Next.js, bukan modul auth Express) |

Kesimpulan: ketiga item di bawah yang sebelumnya ditandai `[x]` sebenarnya
**logikanya lengkap tapi tidak bisa dieksekusi sama sekali** — `node
--check Auth.js`/`kyc.js` akan gagal di tahap resolve-import, sebelum baris
kode pertama jalan. "OAuth2 generik + PKCE" dan "token tersimpan terenkripsi
PQ" itu benar sebagai *desain* (urutan PKCE di `Auth.js` dan pemanggilan
`putSecretEnsureKey` sudah tepat sesuai skema `pq_keys`/`account_secrets`),
tapi sebagai *modul yang bisa jalan*, belum. Dengan `kyc/db.js` dan
`kyc/pq.js` sekarang ada, sisa penghalang untuk **impor** `Auth.js`/`kyc.js`
tinggal `middleware/auth.js` dan ketidakcocokan nama
`oauth-config.js`/`config.js` — lihat tabel di atas. Tapi "bisa diimpor"
belum sama dengan "bisa dipakai beneran": `pq.js` sendiri butuh service
`pq-security` yang belum ada, jadi alur OAuth tetap akan gagal saat runtime
(bukan lagi di tahap import) begitu sampai ke `putSecretEnsureKey`, sampai
service itu dibangun.

**Verifikasi `pq.js` — 3 Des 2026.** Dites dengan `pg` dan `fetch` di-mock
(bukan ke Postgres/pq-security sungguhan, karena keduanya belum siap di
lingkungan ini). Dua jalur dicek dan keduanya benar:
1. Akun tanpa kunci PQ aktif → `pq.js` memanggil `POST /v1/keys/generate`,
   menandai kunci lama (kalau ada) `rotated`, insert kunci baru, baru lalu
   enkripsi dan upsert ke `account_secrets` — urutan DB-nya persis
   `BEGIN → SELECT next version → UPDATE ... rotated → INSERT pq_keys →
   COMMIT → INSERT account_secrets`.
2. Akun yang sudah punya kunci aktif → `pq.js` **tidak** memanggil
   `/v1/keys/generate` sama sekali, langsung pakai kunci yang ada.

- [~] OAuth2 generik + PKCE: `GET /api/auth/:provider/start` dan `/callback`
      — ditulis lengkap di `Auth.js`, **masih tidak bisa jalan**:
      `middleware/auth.js` dan nama `oauth-config.js` masih belum beres
      (lihat tabel di atas)
- [~] Akun otomatis dibuat saat login OAuth pertama; sesi tersimpan
      (`login_method='oauth'`) — logikanya ada di `Auth.js` (blok
      `if (linkRows[0]) ... else ...`), tapi tidak tereksekusi karena file
      masih gagal diimpor (penghalang terakhir: `middleware/auth.js`,
      `oauth-config.js`)
- [~] Token OAuth disimpan terenkripsi PQ (bukan plaintext) — `pq.js` sudah
      ada dan logikanya terverifikasi (lihat catatan verifikasi di atas),
      tapi tetap `[~]` karena bergantung pada service `pq-security` yang
      belum ada; sampai service itu dibangun, `putSecretEnsureKey()` akan
      gagal saat runtime dengan "pq-security tidak bisa dihubungi"
- [x] Buat `kyc/db.js` (pool Postgres + helper `query()`, dipakai `Auth.js`
      dan `kyc.js`) — **selesai 10 Nov 2026**; belum diuji ke Postgres
      sungguhan (perlu `npm install pg` + `DATABASE_URL` terisi)
- [x] Buat `kyc/pq.js` (`putSecretEnsureKey`, `getSecret`,
      `findAccountBySecret`) — **selesai 3 Des 2026**; client HTTP ke
      `pq-security` lewat `PQ_URL`/`INTERNAL_TOKEN` (sesuai `docker.yml`),
      plus logika `pq_keys`/`account_secrets` (ensure-key, rotate, upsert)
      lewat `db.js`. Kontrak endpoint yang diharapkan
      (`POST /v1/keys/generate`, `/v1/secrets/encrypt`, `/v1/secrets/decrypt`)
      didokumentasikan langsung di file. **Belum bisa dipakai end-to-end**
      karena service `pq-security` itu sendiri belum dibangun — lihat item
      baru di bawah
- [ ] **Bangun service `pq-security`** (`services/pq-security/`, FastAPI,
      ML-KEM-768 + AES-256-GCM sesuai `Readme.md`) yang mengimplementasikan
      3 endpoint yang sudah dikontrak di `pq.js`: `/v1/keys/generate`,
      `/v1/secrets/encrypt`, `/v1/secrets/decrypt`, diautentikasi
      `Authorization: Bearer <INTERNAL_TOKEN>`. Ini folder yang direferensikan
      `docker.yml` tapi tidak ada di repo sama sekali — bukan salah lokasi
      seperti `db.js`/`pq.js` kemarin, tapi memang belum pernah ditulis
- [ ] Buat `kyc/middleware/auth.js` (`requireAuth`, dipakai `kyc.js`, juga
      relevan untuk Fase 4)
- [ ] Ganti nama `Oauth/config.js` → `Oauth/oauth-config.js`, atau ubah
      import di `Auth.js` ke `./config.js` — pilih salah satu, lalu samakan
- [ ] Uji OAuth terhadap provider sungguhan (Pi Network: butuh dokumentasi & kredensial; saat ini hanya diuji dengan mock)
- [ ] Endpoint logout / cabut sesi
- [ ] Refresh token & rotasi sesi
- [ ] Rate limit khusus `/api/auth/*` (anti brute-force)
- [ ] Role admin + proteksi endpoint admin (prasyarat Fase 7)
- [ ] Login password (argon2id) — hanya jika dibutuhkan selain OAuth

## Fase 2 — Pengujian & kualitas kode
- [x] Unit test Node.js (vitest + supertest): 34 test
- [x] Unit test Python (pytest): 40 test lulus
- [~] Unit test Go: ditulis (`internal/status_test.go`), belum dijalankan — jalankan `go test ./...`
- [~] End-to-end `test/e2e.sh` (docker compose + curl) — belum dijalankan
- [~] CI GitHub Actions (`.github/workflows/ci.yml`) — belum pernah berjalan
- [~] Test kripto sungguhan (`test_crypto.py`, `test_signing.py`) — otomatis jalan hanya jika liboqs terpasang (ada di image Docker)
- [ ] Integration test dengan PostgreSQL sungguhan untuk `db.py` dan query di route Node.js (saat ini semua query hanya di-mock)
- [ ] Linter: eslint, golangci-lint, ruff
- [ ] Target coverage + laporan di CI

## Fase 3 — Keamanan & lisensi
Model keamanan (tipe enkripsi, `security_profiles`):
- [~] `standard` = ML-KEM-768 + AES-256-GCM, `high` = ML-KEM-1024 + AES-256-GCM
- [~] Pilihan model dibatasi oleh paket (`allowed_security_models`), **diklaim**
      "dicek di pq-security" — tapi lihat tinjauan Fase 1 (3 Des 2026):
      service `pq-security` itu sendiri tidak ada di mana pun di repo, jadi
      pengecekan ini belum bisa benar-benar terjadi di mana pun saat ini
- [~] Berganti model membuat kunci baru; data lama tetap terbaca dengan kunci
      lamanya — logika ini juga bergantung pada `pq-security` yang sama

Model lisensi (`license_plans`, `licenses`):
- [x] Paket `free` / `pro` / `enterprise` (angka batas masih placeholder)
- [x] Lisensi diterbitkan dengan payload kanonik yang ditandatangani **ML-DSA-65**, kunci sistem di `pq_keys` (account_id NULL)
- [x] Verifikasi tanda tangan, deteksi kedaluwarsa (fail-closed), revoke, supersede otomatis saat terbit ulang
- [x] Batas bookmark per paket benar-benar ditegakkan di API (403 `plan_limit_reached`)
- [x] Migrasi 005 dengan hak akses minimum (`license_plans` read-only untuk aplikasi)

Yang masih harus dikerjakan:
- [ ] **Ganti `kms.py` (file-based, dev only) dengan Vault / AWS KMS / GCP KMS — wajib sebelum produksi**
- [ ] Re-enkripsi data lama setelah ganti model/rotasi (saat ini data lama tetap di algoritma lama)
- [ ] Rotasi kunci terjadwal (worker Go)
- [ ] Tanda tangan ML-DSA pada `audit_logs` (kolom `signature` sudah ada, belum diisi)
- [ ] Tegakkan `max_wallets` (belum ada endpoint wallet)
- [ ] Worker Go: tandai lisensi kedaluwarsa jadi `expired` dan panggil `purge_expired_oauth_states()` (fungsi SQL ada, belum dipanggil). Catatan: akses sudah benar karena query selalu mengecek `expires_at`; ini hanya soal kerapian data
- [ ] KYC: review/approve oleh admin dan webhook provider KYC
- [ ] TLS antar service jika database/service dipisah jaringan
- [ ] Audit dependency (npm audit, pip-audit, govulncheck) + secrets scanning (gitleaks) di CI

## Fase 4 — Integrasi frontend (Next.js)
- [ ] Halaman `[lang]/@pibrowser/account/[account]` → `GET /api/:lang/account/:account`
- [ ] Alur login: `GET /api/auth/:provider/start` → redirect → `/callback` → simpan token
- [ ] Halaman `kyc` → `GET/POST /api/me/kyc` (dokumen lewat hosted flow provider, bukan lewat API ini)
- [ ] Halaman pengaturan: profil, model keamanan, paket/lisensi
- [ ] Penanganan error konsisten (401, 403 `plan_limit_reached`/`plan_not_allowed`, 404, 409)

## Fase 5 — Observability
- [ ] Structured logging (JSON) di ketiga service
- [ ] `/ready` terpisah dari `/health` (cek koneksi database)
- [ ] Metrics Prometheus + dashboard dasar
- [ ] Alert: worker reconcile gagal terus, lonjakan 401/403, error pq-security

## Fase 6 — Produksi & operasi
- [ ] Jalankan dan perbaiki hasil nyata dari: `docker compose up`, `test/e2e.sh`, `go test`, CI
- [ ] CI/CD: build & push image, migrate otomatis saat deploy
- [ ] Staging terpisah dari production
- [ ] Backup terjadwal database **dan volume `kms`** (tanpa `kms`, data terenkripsi tidak bisa dipulihkan)
- [ ] Uji restore berkala
- [ ] Load test API
- [ ] Runbook insiden (DB down, worker macet, kunci hilang/bocor)

## Fase 7 — Monetisasi & administrasi lisensi
- [ ] Alur pembayaran → penerbitan lisensi (`POST /accounts/:id/license` di pq-security sudah siap; belum ada pemicunya)
- [ ] Panel/endpoint admin: terbitkan, cabut, lihat lisensi
- [ ] Notifikasi lisensi akan habis
- [ ] Tentukan angka batas paket final (bookmark, wallet, fitur)

## Backlog
- Notifikasi (push/email)
- Multi-wallet per akun (skema sudah mendukung)
- Konten multi-bahasa penuh (bukan hanya kolom `lang`)
- Rate limit per akun (bukan hanya per IP)
- Multi-provider OAuth sekaligus (saat ini satu provider lewat env)

## Keputusan yang masih dibutuhkan dari pemilik proyek
1. Provider OAuth yang dipakai (Pi Network atau lain) dan dokumentasinya
2. Angka batas final tiap paket
3. Siapa yang menerbitkan lisensi (admin manual atau otomatis dari pembayaran)
4. Lisensi perangkat lunak repo (file `LICENSE`: MIT, Apache-2.0, proprietary, dll.) — belum dipilih, sengaja tidak diasumsikan
5. Field sebenarnya di halaman `kyc` frontend (tabel `kyc_verifications` masih kerangka umum)
