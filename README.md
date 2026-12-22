# ZafaSys

ZafaSys adalah aplikasi manajemen operasional distribusi konsinyasi berbasis Laravel untuk mengelola data master, transaksi, follow up pelanggan via WhatsApp, serta dua modul analitik: **Inventory Optimization** (EOQ, Safety Stock, Reorder Point) dan **Partner Performance** (Hybrid Recommendation System). Seluruh modul berjalan di atas data operasional yang sama (barang, toko, pengiriman, retur).

## Fitur Utama

- Autentikasi, session timeout, dan proteksi akses berbasis middleware.
- Manajemen role dan permission menggunakan Spatie Permission.
- Master data: Barang, Toko (dengan koordinat/geocoding), Customer, Barang Toko.
- Transaksi: Pemesanan, Pengiriman, dan Retur.
- Follow up pelanggan dengan integrasi WhatsApp (Wablas).
- **Inventory Optimization**: dashboard monitoring stok, rekomendasi jumlah dan interval kirim, serta notifikasi Reorder Point (lihat [bagian modul](#modul-inventory-optimization)).
- **Partner Performance**: skoring, kategorisasi, dan perankingan kinerja mitra toko dengan metode hybrid CBF + CF (lihat [bagian modul](#modul-partner-performance)).
- Pengaturan parameter analitik: biaya pemesanan (global dan override per toko), biaya penyimpanan per produk, Z-score per toko/barang, dan interval minimum pengiriman.
- Pengaturan notifikasi dan utilitas cache refresh untuk performa.
- Otomasi terjadwal untuk sinkronisasi follow up dan data aktif Z-score.

## Stack Teknologi

- PHP 8.5.5+
- Laravel 13
- MySQL/MariaDB (direkomendasikan), atau SQLite untuk pengembangan sederhana
- Vite 8 + Tailwind CSS 4
- Laravel AdminLTE
- Spatie Laravel Permission
- Yajra DataTables
- Laravel Excel (Maatwebsite): ekspor laporan
- Chart.js: grafik dashboard dan laporan Partner Performance
- Leaflet.js: peta interaktif sebaran toko pada dashboard Inventory Optimization
- Redis client (predis/phpredis): opsional untuk pengembangan; dipakai sebagai cache dan queue pada deployment produksi

## Modul Inventory Optimization

Modul ini menghasilkan rekomendasi kuantitas dan jadwal pengiriman untuk setiap kombinasi **toko × barang**, lalu menandai kombinasi yang stoknya sudah menyentuh Reorder Point. Karena sistem berbasis konsinyasi, data **retur** (`total_terjual`) dipakai sebagai proksi permintaan aktual.

### Halaman dan Fitur

| Halaman | Fungsi |
| --- | --- |
| Dashboard Inventory Optimization | Lima kartu ringkasan (toko mitra aktif, kombinasi produk dipantau, kombinasi di bawah ROP, peringatan shelf life, kombinasi stok aman), peta toko berbasis Leaflet dengan pencarian toko, dan auto-refresh setiap 5 menit. |
| Setting EOQ | Biaya pemesanan global (mis. transportasi, tenaga packing), override biaya pemesanan per toko, dan biaya penyimpanan per produk (persentase dari harga pokok). |
| Setting Z-Score | Service level per kombinasi toko-produk. Hanya satu baris Z-score yang boleh aktif per kombinasi. |
| Interval Pengiriman | Interval minimum pengiriman dalam hari (rentang 0–365; 0 berarti tanpa batas minimum). |
| Notifikasi Reorder Point | Ikon lonceng di navbar yang menampilkan kombinasi dengan stok aktual ≤ ROP, diperbarui mengikuti siklus auto-refresh. |

### Alur Perhitungan

`RekomendasiService` mengorkestrasi `EoqService`, `SsService`, dan `RopService` secara berurutan, lalu menerapkan batasan masa simpan (`hitungLayer2()`) dan menyimpan hasilnya ke tabel `inventory_rekomendasi` (upsert).

| Komponen | Rumus / Aturan |
| --- | --- |
| Permintaan tahunan (D) | `(penjualan_aktual / hari_observasi) × 365`. Periode observasi default 365 hari dari tabel `retur`. |
| Biaya pesan (S) | Jumlah seluruh komponen biaya global; komponen dengan nama sama pada `eoq_biaya_pesan_toko` menggantikan nilai global untuk toko tersebut. |
| Biaya simpan (H) | Agregasi persentase komponen biaya simpan × harga pokok produk per tahun. |
| EOQ | `Q* = √(2DS/H)`; frekuensi `N = D/Q*`; interval `T = (Q*/D) × 365` hari. |
| Safety Stock | `SS = Z × √(L × σd² + d² × σL²)`, dibulatkan ke atas. `L` dan `σL` dari selisih `tanggal_pengiriman` dan `tanggal_terima`. |
| Resolusi Z-score | (1) baris `is_active = true` untuk pasangan toko-barang; (2) baris service level 95%; (3) konstanta Z = 1,6449. |
| Reorder Point | `ROP = ceil(d × L + SS)`, minimal 1 jika permintaan harian > 0. |
| Batas aman shelf life | `round(shelf_life × 0,7)`. Jika interval EOQ melebihi batas ini, interval dikoreksi dan `shelf_life_flag` diset 1. |
| Interval kirim | Dibatasi dari bawah oleh interval minimum (override per toko jika ada, selain itu konfigurasi global; default 14 hari). |
| Jumlah kirim (Q kirim) | `d × interval_kirim`, dibatasi maksimum EOQ, dibulatkan ke bawah ke kelipatan 5, minimum 5 unit. |
| Stok aktual | `total_kirim (status terkirim) − total_terjual − total_retur`, dari seluruh histori tanpa batas tanggal. |
| Status ROP | `is_below_rop` bernilai true jika stok aktual ≤ ROP. |

Catatan: jika data retur pada jendela 365 hari kosong, `SsService` menggeser jendela pengamatan mundur dari tanggal retur terakhir (adaptive window). Jika hanya ada satu titik data, `σd` didekati dengan `√d`. Produk tanpa `shelf_life` pada data barang akan menghasilkan error kalkulasi, sehingga kolom tersebut wajib diisi.

### Tabel Basis Data

Seluruh tabel baru bersifat non-destruktif terhadap tabel existing.

| Tabel | Fungsi |
| --- | --- |
| `eoq_biaya_pesan_global` | Komponen biaya pemesanan yang berlaku untuk semua toko. |
| `eoq_biaya_pesan_toko` | Override komponen biaya pemesanan per toko. |
| `eoq_biaya_simpan` | Komponen biaya simpan per barang (persentase dari harga pokok). |
| `ss_zscore_setting` | Service level dan Z-score per toko-barang beserta status aktif. |
| `konfigurasi_interval` | Interval minimum pengiriman global (hari). |
| `inventory_rekomendasi` | Hasil kalkulasi per `barang_toko_id`: EOQ, SS, ROP, interval, Q kirim, stok aktual, flag, dan snapshot parameter yang dipakai. |

## Modul Partner Performance

Modul ini mengevaluasi kinerja mitra (toko) dengan **Hybrid Recommendation System** yang menggabungkan Content-Based Filtering (CBF) berbasis KPI dan Item-Based Collaborative Filtering (CF) berbasis pola penjualan produk antar mitra. Hasilnya berupa skor, kategori, dan peringkat mitra per periode.

### Halaman dan Fitur

| Halaman | Route / URL | Fungsi |
| --- | --- | --- |
| Dashboard Partner Performance | `dashboard.partner-performance` (`/dashboard/partner-performance`) | Donut chart distribusi kategori mitra (klik kategori untuk memfilter), bar chart Top 10 skor hybrid, serta navigasi ke detail mitra. Data dimuat via AJAX. |
| Report Partner Performance | `analytics.partner-performance.index` (`/analytics/partner-performance`) | Filter (kategori, kecamatan, nama toko), tabel ranking interaktif (DataTables), kalkulasi on-demand, dan ekspor evaluasi ke Excel. |
| Detail Mitra | `/analytics/partner-performance/history/{partnerId}` | Modal berisi identitas mitra, skor akhir, dan rincian tiga indikator KPI dalam grafik batang dan radar. |

Seluruh halaman dilindungi autentikasi dan permission middleware.

### Metode Penilaian

Pipeline berjalan berurutan dan dikoordinasikan oleh `PartnerPerformanceService`:

1. `KpiService` menghitung tiga KPI per mitra (Total Sales Volume, Return Rate, Transaction Frequency) dari data pengiriman dan retur, lalu menormalisasinya dengan Min-Max: `X' = (X − Xmin) / (Xmax − Xmin)`.
2. `CbfService` menghitung `Score_CBF` sebagai weighted sum KPI ternormalisasi (`Σ wᵢ × KPIᵢ`, `Σ wᵢ = 1`).
3. `CfService` menghitung `Score_CF` item-based dari matriks interaksi mitra-produk, menggunakan cosine similarity antar produk yang dibobot dengan performa penjualan produk di seluruh mitra.
4. `HybridService` menggabungkan keduanya: `Score_Hybrid = α × Score_CBF + (1 − α) × Score_CF`.
5. Mitra diurutkan dan dikategorikan menggunakan kuartil: **A** (Sangat Baik), **B** (Baik), **C** (Cukup), **D** (Perlu Perhatian). Hasil disimpan (upsert) ke `partner_scores`.

Parameter bawaan: `α = 0,3`, jendela data 12 bulan, batas kuartil 0,25 / 0,50 / 0,75. Nilai `α` dapat dikonfigurasi saat kalkulasi.

Evaluasi offline (Precision@K, Recall@K, NDCG@K) dilakukan di luar aplikasi menggunakan Python (Pandas/NumPy) dari data hasil ekspor Excel. Pada dataset 23 mitra aktif, `α = 0,3` dengan `K = 10` dipilih sebagai default (Precision@10 = 0,70; Recall@10 = 0,6364; NDCG@10 = 0,7919). Ukuran dataset ini kecil, sehingga hasilnya sebaiknya dibaca sebagai indikasi awal.

### Tabel Basis Data

| Tabel | Fungsi |
| --- | --- |
| `partner_scores` | Skor hybrid akhir, kontribusi CBF/CF, `hybrid_alpha`, kategori, dan peringkat per mitra per periode. |
| `partner_kpi_scores` | Nilai KPI mentah dan ternormalisasi, vektor KPI, serta bobot CBF yang dipakai. |
| `partner_cf_scores` | Skor CF item-based, faktor keberagaman produk, dan metadata kalkulasi. |
| `partner_cf_similarity` | Nilai kemiripan antar pasangan mitra (`toko_id_a`, `toko_id_b`) per periode. |

Model terkait: `PartnerPerformanceScore`, `PartnerKpiScore`, `PartnerCfScore`, dan `PartnerCfSimilarity`. Data sumber berasal dari tabel `barang`, `toko`, `pengiriman`, dan `retur`.

## Prasyarat

Pastikan perangkat pengembangan sudah memiliki:

- PHP sesuai requirement `composer.json`
- Composer 2+
- Node.js 20+ dan npm 10+
- Database server (MySQL/MariaDB direkomendasikan)
- Ekstensi PHP yang umum untuk Laravel (mbstring, openssl, pdo, tokenizer, xml, ctype, json)
- Python 3 dengan Pandas dan NumPy (opsional, hanya untuk evaluasi model Partner Performance di luar aplikasi)

## Instalasi Cepat

1. Clone repository lalu masuk ke folder proyek.
2. Install dependency backend:

```bash
composer install
```

3. Salin file environment:

```bash
cp .env.example .env
```

4. Isi konfigurasi utama di `.env` (database, URL aplikasi, dan integrasi pihak ketiga).
5. Generate app key:

```bash
php artisan key:generate
```

6. Jalankan migrasi dan seeder dasar:

```bash
php artisan migrate --seed
```

   Migrasi akan membuat tabel modul Inventory Optimization dan Partner Performance tanpa mengubah tabel existing.

7. Install dependency frontend:

```bash
npm install
```

8. Jalankan Vite (development) atau build aset produksi:

```bash
npm run dev
# atau
npm run build
```

9. Buat symbolic link storage publik:

```bash
php artisan storage:link
```

10. Jalankan aplikasi:

```bash
php artisan serve
```

## Alternatif Script Siap Pakai

Project ini menyediakan script Composer:

```bash
composer run setup
composer run dev
```

- `setup` akan menjalankan install, generate key, migrate, install npm, dan build aset.
- `dev` akan menjalankan server, queue listener, log tail (`pail`), dan Vite secara paralel.

## Konfigurasi Environment Penting

Berikut variabel `.env` yang umum dipakai:

| Kategori | Variabel |
| --- | --- |
| Aplikasi | `APP_NAME`, `APP_ENV`, `APP_DEBUG`, `APP_URL` |
| Database | `DB_CONNECTION`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` |
| Session/Cache/Queue | `SESSION_DRIVER`, `SESSION_LIFETIME`, `CACHE_STORE`, `QUEUE_CONNECTION` |
| Redis (opsional) | `REDIS_CLIENT`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` |
| WhatsApp Wablas | `WABLAS_API_URL`, `WABLAS_TOKEN`, `WABLAS_DEVICE_ID`, `APP_ADMIN_PHONE` |
| Follow up upload | `MAX_IMAGE_SIZE`, `ALLOWED_IMAGE_FORMATS` |
| Maps/Geocoding | `GOOGLE_MAPS_API_KEY`, `GEOCODING_USER_AGENT`, `GEOCODING_TIMEOUT` |

Catatan:

- Jangan commit token/secret produksi ke repository.
- Untuk fitur follow up WhatsApp, `WABLAS_TOKEN` wajib terisi.
- Kalkulasi Partner Performance yang berat sebaiknya dijalankan lewat queue; pastikan `QUEUE_CONNECTION` dan worker aktif di produksi.

## Seeder Awal dan Akun Default

Seeder default (`DatabaseSeeder`) menjalankan:

- `RoleSeeder`
- `UserSeeder`
- `MigrateRolesToSpatieSeeder`
- `BarangSeeder`

Akun admin default dari seeder:

- Username: `admin`
- Password: `admin123`

Segera ubah password setelah login pertama.

Seeder tambahan (opsional) tersedia di folder `database/seeders` seperti `TokoSeeder`, `PengirimanSeeder`, `SsZscoreSettingSeeder`, dan lainnya.

### Prasyarat Data untuk Modul Analitik

- **Inventory Optimization**: setiap barang perlu `shelf_life` dan harga pokok; biaya pemesanan global (`S`) harus terisi, jika tidak kalkulasi EOQ ditolak; biaya simpan per produk perlu dikonfigurasi. Data pengiriman (dengan `tanggal_terima`) dan retur (dengan `total_terjual`) menjadi dasar perhitungan permintaan dan lead time.
- **Partner Performance**: membutuhkan riwayat pengiriman dan retur per toko pada periode yang dianalisis (jendela bawaan 12 bulan).

## Scheduler dan Otomasi

Aplikasi memiliki beberapa pekerjaan terjadwal (misalnya sinkronisasi status follow up, cleanup data, health check, dan sinkronisasi pasangan aktif Z-score yang dipakai kalkulasi Inventory Optimization).

Untuk menjalankan scheduler:

```bash
php artisan schedule:work
```

Atau gunakan cron (Linux):

```bash
* * * * * php /path/to/project/artisan schedule:run >> /dev/null 2>&1
```

Timezone scheduler diset ke `Asia/Jakarta`. Definisi jadwal berada di `bootstrap/app.php` (`withSchedule()`).

## Perintah Artisan Penting

Contoh command operasional yang tersedia:

```bash
php artisan followup:sync-status --days=7 --status=sent --limit=100
php artisan followup:cleanup --days=90
php artisan whatsapp:debug --check-config
php artisan whatsapp:debug --check-device
php artisan zscore:sync-active-pairs --days=180
php artisan cache:refresh-barang
php artisan cache:refresh-toko
php artisan cache:refresh-pengiriman
php artisan cache:refresh-retur
php artisan login:cleanup --days=7
php artisan user:diagnose admin
php artisan user:fix-admin admin
```

## Pengujian

Jalankan test dengan:

```bash
php artisan test
```

Atau via Composer script:

```bash
composer test
```

## Struktur Singkat Modul

- `app/Http/Controllers`: alur request fitur utama, termasuk `DashboardPartnerPerformanceController` dan `PartnerPerformanceController`.
- `app/Services`: logika bisnis dan integrasi, antara lain `RekomendasiService`, `EoqService`, `SsService`, `RopService`, `ZscoreActivePairSyncService` (Inventory Optimization) serta `PartnerPerformanceService`, `KpiService`, `CbfService`, `CfService`, `HybridService` (Partner Performance).
- `app/Models`: model Eloquent, termasuk `PartnerPerformanceScore`, `PartnerKpiScore`, `PartnerCfScore`, `PartnerCfSimilarity`.
- `app/Helpers`: helper domain/master data.
- `app/Console/Commands`: command maintenance dan operasional.
- `resources/views`: antarmuka berbasis Blade.
- `routes/web.php`: definisi route web aplikasi.
