$(function () {

    /* ═══════════════════════════════════════════════════════════
        DATA PARTNER PERFORMANCE
    ═══════════════════════════════════════════════════════════ */
    const PARTNER_PERFORMANCE_CONFIG = (window.PARTNER_PERFORMANCE_CONFIG && typeof window.PARTNER_PERFORMANCE_CONFIG === 'object')
        ? window.PARTNER_PERFORMANCE_CONFIG
        : {};
    const serverData = Array.isArray(PARTNER_PERFORMANCE_CONFIG.serverData)
        ? PARTNER_PERFORMANCE_CONFIG.serverData
        : [];
    const serverMeta = (PARTNER_PERFORMANCE_CONFIG.serverMeta && typeof PARTNER_PERFORMANCE_CONFIG.serverMeta === 'object')
        ? PARTNER_PERFORMANCE_CONFIG.serverMeta
        : {};
    const API_DATA_URL = PARTNER_PERFORMANCE_CONFIG.apiDataUrl || '/analytics/partner-performance/api/data';
    const API_REK_URL = PARTNER_PERFORMANCE_CONFIG.apiRecommendationUrl || '/analytics/partner-performance/api/recommendations';
    const AUTO_SYNC_MS = Number(PARTNER_PERFORMANCE_CONFIG.autoSyncMs || 30000);
    let DATA = Array.isArray(serverData) ? serverData : [];
    let TOTAL_ACTIVE_MITRA = Number(serverMeta.total_active_partners || 0);
    let DATA_STATUS = (PARTNER_PERFORMANCE_CONFIG.dataStatus && typeof PARTNER_PERFORMANCE_CONFIG.dataStatus === 'object')
        ? PARTNER_PERFORMANCE_CONFIG.dataStatus
        : null;

    /* ── Config KPI — label ringkas untuk user non-teknis ── */
    const KPI_CFG = [
        { key: 'total_sales', label: 'Volume Penjualan', icon: 'fas fa-box', color: '#1F7A4D' },
        { key: 'return_rate', label: 'Tingkat Retur', icon: 'fas fa-undo', color: '#A7472E', inv: true },
        { key: 'trans_freq', label: 'Frekuensi Pengiriman', icon: 'fas fa-receipt', color: '#1E607F' },
    ];


    const KAT_COL = { A: '#1F7A4D', B: '#1E607F', C: '#9A6B22', D: '#A7472E' };
    const KAT_BG = { A: '#E7F4ED', B: '#E7F1F6', C: '#F9F1E4', D: '#FBEDE8' };
    const KAT_DESC = {
        A: 'Mitra ini berada di posisi terbaik. Kinerja penjualan sangat baik, retur rendah, dan transaksi konsisten.',
        B: 'Kinerja mitra ini baik dan cukup stabil. Masih ada ruang untuk ditingkatkan agar masuk kategori terbaik.',
        C: 'Kinerja mitra ini mulai menurun. Beberapa indikator perlu diperhatikan agar tidak turun lebih jauh.',
        D: 'Mitra ini menunjukkan kinerja yang mengkhawatirkan. Pengiriman perlu ditahan sambil dilakukan evaluasi.',
    };
    const KAT_META = {
        A: { icon: 'fas fa-medal', short: 'Sangat Baik', title: 'Kategori A - Kinerja sangat baik, prioritas distribusi' },
        B: { icon: 'fas fa-thumbs-up', short: 'Baik', title: 'Kategori B - Kinerja baik dan cukup stabil' },
        C: { icon: 'fas fa-exclamation-circle', short: 'Pantau', title: 'Kategori C - Perlu perhatian dan evaluasi berkala' },
        D: { icon: 'fas fa-shield-alt', short: 'Risiko', title: 'Kategori D - Mitra berisiko, perlu review pengiriman' },
    };

    let filtered = [...DATA];
    let sortCol = 'hybrid', sortOrd = 'desc';
    let pageSize = 10, currentPage = 1;
    let barInst = null, radarInst = null;
    let alpha = Number(serverMeta.alpha || 0.3), beta = Number(serverMeta.beta || 0.5);
    let syncInFlight = false;
    let dataRequestSequence = 0;
    let latestAppliedSequence = 0;
    let latestSnapshotHash = String(serverMeta.snapshot_hash || '');
    let latestSnapshotTimestamp = parseSnapshotTimestamp(
        serverMeta.snapshot_generated_at || serverMeta.generated_at || ''
    );

    function parseSnapshotTimestamp(value) {
        if (!value) {
            return 0;
        }

        const normalized = String(value).replace(' ', 'T');
        const parsed = Date.parse(normalized);
        return Number.isNaN(parsed) ? 0 : parsed;
    }

    function extractSnapshotMeta(res) {
        const snapshot = (res && res.snapshot && typeof res.snapshot === 'object') ? res.snapshot : {};
        const meta = (res && res.kpi_meta && typeof res.kpi_meta === 'object') ? res.kpi_meta : {};

        return {
            hash: String(snapshot.hash || meta.snapshot_hash || ''),
            generatedAt: snapshot.generated_at || meta.snapshot_generated_at || meta.generated_at || '',
            isStale: Boolean(snapshot.is_stale || meta.snapshot_stale || false),
        };
    }

    function shouldApplyPayload(res, requestSeq) {
        if (requestSeq < latestAppliedSequence) {
            return false;
        }

        const snapshotMeta = extractSnapshotMeta(res);
        const incomingTimestamp = parseSnapshotTimestamp(snapshotMeta.generatedAt);

        if (latestSnapshotTimestamp > 0 && incomingTimestamp > 0 && incomingTimestamp < latestSnapshotTimestamp) {
            return false;
        }

        return true;
    }

    function applyBackendPayload(res, options = {}) {
        if (!(res && res.success && Array.isArray(res.frontend_data))) {
            return false;
        }

        const requestSeq = Number(options.requestSeq || 0);
        if (!shouldApplyPayload(res, requestSeq)) {
            return false;
        }

        const activeFromMeta = Number((res.kpi_meta && res.kpi_meta.total_active_partners) || 0);
        const activeFromSummary = Number((res.summary && res.summary.total_active_partners) || 0);
        TOTAL_ACTIVE_MITRA = activeFromMeta > 0 ? activeFromMeta : activeFromSummary;
        DATA_STATUS = (res.data_status && typeof res.data_status === 'object') ? res.data_status : DATA_STATUS;
        alpha = Number((res.kpi_meta && res.kpi_meta.alpha) || alpha || 0.3);
        beta = Number((res.kpi_meta && res.kpi_meta.beta) || beta || 0.5);
        DATA = res.frontend_data;

        const snapshotMeta = extractSnapshotMeta(res);
        if (snapshotMeta.hash) {
            latestSnapshotHash = snapshotMeta.hash;
        }

        const incomingTimestamp = parseSnapshotTimestamp(snapshotMeta.generatedAt);
        if (incomingTimestamp > 0) {
            latestSnapshotTimestamp = incomingTimestamp;
        }

        latestAppliedSequence = Math.max(latestAppliedSequence, requestSeq);

        refreshWilayahFilterOptions();

        if (options.preservePage) {
            applyFilters({ preservePage: true });
        } else {
            filtered = [...DATA];
            currentPage = 1;
            renderAll(filtered);
        }

        return true;
    }

    function hasScoringData() {
        return !!(DATA_STATUS && DATA_STATUS.flags && DATA_STATUS.flags.ready_for_scoring);
    }

    function refreshWilayahFilterOptions() {
        const wilSelect = $('#fWilayah');
        if (!wilSelect.length) {
            return;
        }

        const currentValue = wilSelect.val() || '';
        const wilayahList = Array.from(new Set(
            (Array.isArray(DATA) ? DATA : [])
                .map(d => String(d && d.wil ? d.wil : '').trim())
                .filter(Boolean)
        )).sort((a, b) => a.localeCompare(b, 'id'));

        wilSelect.empty();
        wilSelect.append($('<option>', { value: '', text: 'Semua Wilayah' }));

        wilayahList.forEach((wilayah) => {
            wilSelect.append($('<option>', { value: wilayah, text: wilayah }));
        });

        if (currentValue && wilayahList.includes(currentValue)) {
            wilSelect.val(currentValue);
        } else {
            wilSelect.val('');
        }
    }

    /* ══════════════════════════════════════════════════════════
       RENDER TABEL RANKING — kolom baru tanpa insight/rekomendasi
    ══════════════════════════════════════════════════════════ */
    function renderTable(data) {
        const sorted = [...data].sort((a, b) => {
            if (sortCol === 'hybrid' && sortOrd === 'desc') {
                return (Number(a.rank) || 0) - (Number(b.rank) || 0);
            }

            const valA = sortCol === 'performance' ? (a.sell_through_pct ?? a.performance) : a[sortCol];
            const valB = sortCol === 'performance' ? (b.sell_through_pct ?? b.performance) : b[sortCol];
            return sortOrd === 'desc' ? valB - valA : valA - valB;
        });
        const totalRows = sorted.length;
        const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
        if (currentPage > totalPages) currentPage = totalPages;
        const startIdx = totalRows ? ((currentPage - 1) * pageSize) : 0;
        const paged = sorted.slice(startIdx, startIdx + pageSize);

        $('#infoTotal').text('');
        if (!sorted.length) {
            const emptyText = DATA.length ? 'Tidak ada mitra yang cocok dengan filter yang dipilih.' : '&nbsp;';
            // colspan=7: No. | Nama Toko | Wilayah | Kategori | Skor Kinerja | Total Terjual | Detail
            $('#tblBody').html(`<tr><td colspan="7" class="text-center py-4 text-muted">${emptyText}</td></tr>`);
            $('#pageInfo').text('Menampilkan 0 dari 0 mitra');
            $('#tblPagination').html('');
            return;
        }

        const startHuman = startIdx + 1;
        const endHuman = Math.min(startIdx + pageSize, totalRows);
        $('#pageInfo').text(`Menampilkan ${startHuman}–${endHuman} dari ${totalRows} mitra`);

        const prevDisabled = currentPage === 1 ? 'disabled' : '';
        const nextDisabled = currentPage === totalPages ? 'disabled' : '';
        let pageBtns = `<button class="table-page-btn" data-page="${currentPage - 1}" ${prevDisabled}><i class="fas fa-chevron-left"></i></button>`;

        const span = 2;
        const pStart = Math.max(1, currentPage - span);
        const pEnd = Math.min(totalPages, currentPage + span);
        for (let p = pStart; p <= pEnd; p++) {
            pageBtns += `<button class="table-page-btn ${p === currentPage ? 'active' : ''}" data-page="${p}">${p}</button>`;
        }
        pageBtns += `<button class="table-page-btn" data-page="${currentPage + 1}" ${nextDisabled}><i class="fas fa-chevron-right"></i></button>`;
        $('#tblPagination').html(pageBtns);

        // Warna kolom Skor Kinerja MENGIKUTI KATEGORI mitra, bukan threshold nilai.
        // Ini memastikan konsistensi visual antara badge kategori dan progress bar skor.
        const KAT_COLOR = { A: '#1F7A4D', B: '#1E607F', C: '#9A6B22', D: '#A7472E' };

        $('#tblBody').html(paged.map((d, i) => {
            const nama = String((d && d.nama) || '-');
            const wilayah = String((d && d.wil) || '-');
            const k = ['A', 'B', 'C', 'D'].includes(String((d && d.kat) || '')) ? String(d.kat) : 'D';
            const kMeta = KAT_META[k] || KAT_META.D;
            const hybridVal = Number((d && d.hybrid) || 0);
            const hPct = Math.round(Math.max(0, Math.min(1, hybridVal)) * 100);
            // Warna mengikuti kategori — bukan threshold nilai hybrid
            const hCol = KAT_COLOR[k] || KAT_COLOR.D;
            const tSales = ((((d || {}).kpi || {}).total_sales || {}).raw || '-');
            const partnerId = String((d && d.id) || '');

            // Tingkat Jual DIHAPUS dari kolom tabel utama.
            // Informasi ini masih tersedia di modal Detail (sell_through_pct, kpi.return_rate).
            // Alasan: bukan output algoritma hybrid — hanya support metric yang menambah
            // cognitive load tanpa menambah makna dari sisi penelitian.

            return `
        <tr class="partner-row">
            <td class="text-center">${startIdx + i + 1}</td>
            <td style="font-weight:600;">${nama}</td>
            <td><span class="text-muted" style="font-size:12px;">${wilayah}</span></td>
            <td class="text-center">
                <span class="kat-chip kat-chip-${k.toLowerCase()}" data-toggle="tooltip" title="${kMeta.title}">
                    <span class="kat-chip-badge">${k}</span>
                    <i class="${kMeta.icon} kat-chip-icon"></i>
                    <span class="kat-chip-label">${kMeta.short}</span>
                </span>
            </td>
            <td class="text-center">
                <div class="d-inline-flex align-items-center" style="gap:6px;">
                    <div class="prog-wrap">
                        <div class="prog-fill" style="width:${hPct}%;background:${hCol};"></div>
                    </div>
                    <strong style="font-size:13px;color:${hCol};min-width:36px;">${hPct}%</strong>
                </div>
            </td>
            <td class="text-center">
                <span style="font-size:12px;font-weight:600;color:#1a1a18;">${tSales}</span>
            </td>
            <td class="text-center">
                ${partnerId
                    ? `<button class="btn btn-outline-warning btn-sm btn-detail"
                               data-id="${partnerId}"
                               style="font-size:11px;padding:4px 12px;border-radius:8px;font-weight:600;">
                        <i class="fas fa-eye mr-1"></i>Detail
                    </button>`
                    : '<span class="text-muted">-</span>'}
            </td>
        </tr>`;
        }).join(''));
        $('[data-toggle="tooltip"]').tooltip();
    }



    /* ══════════════════════════════════════════════════════════
       MODAL DETAIL — klik tombol Detail
    ══════════════════════════════════════════════════════════ */
    $(document).on('click', '.btn-detail', function () {
        const d = DATA.find(x => x.id === $(this).data('id'));
        if (!d) return;
        const k = d.kat;
        const col = KAT_COL[k];
        const bg = KAT_BG[k];

        /* ── Header ── */
        const ini = d.nama.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
        $('#mNama').text(d.nama);
        $('#mSub').text(d.wil + ' · ' + d.id);
        $('#mAv').text(ini).css({ background: bg, border: '2px solid ' + col, color: col });

        /* ── Skor Hybrid dalam persen ── */
        const hPct = Math.round(d.hybrid * 100);
        $('#mHeroBox').css({ background: bg, 'border-color': col, color: col });
        $('#mHPct').text(hPct + '%');
        $('#mHLabel').text('Skor Kinerja Mitra — Kategori ' + k);
        $('#mHDesc').text(KAT_DESC[k]);

        /* ── Perhitungan strip ── */
        const cfMix = (beta * d.user) + ((1 - beta) * d.item);
        const hCalc = (alpha * d.cbf) + ((1 - alpha) * cfMix);
        const cbfPct = Math.round(d.cbf * 100) + '%';
        const cfPct = Math.round(cfMix * 100) + '%';
        const resPct = Math.round(hCalc * 100) + '%';
        $('#cCBF').text(cbfPct);
        $('#cCF').text(cfPct);
        $('#cResult').text(resPct).css('color', col);
        $('#cAlpha').text(alpha.toFixed(1));
        $('#c1Alpha').text((1 - alpha).toFixed(1));
        $('#calcNote').html(
            'Sistem menggabungkan dua pendekatan: <strong>kecocokan profil toko</strong> (seberapa mirip KPI toko ini dengan toko-toko lain) ' +
            'dan <strong>pola transaksi</strong> (seberapa baik rekam jejak penjualan dan distribusi produk). ' +
            'Hasilnya dikombinasikan menggunakan bobot hybrid yang aktif pada periode perhitungan ini.'
        );

        /* ── 3 KPI dalam bentuk info sederhana ── */
        const kpiNoteInv = { return_rate: '(lebih rendah = lebih baik)' };
        $('#kpiGrid').html(KPI_CFG.map(cfg => {
            const kpi = d.kpi[cfg.key];
            if (!kpi) return '';
            const note = kpiNoteInv[cfg.key] ? `<small style="color:#bbb;font-size:10px;">${kpiNoteInv[cfg.key]}</small>` : '';
            return `
        <div class="kpi-card" style="border-left:3px solid ${cfg.color};">
            <div class="kpi-card-icon"><i class="${cfg.icon}" style="color:${cfg.color};"></i></div>
            <div class="kpi-card-label" style="color:#555;">${cfg.label}</div>
            <div class="kpi-card-val" style="color:${cfg.color};font-size:18px;font-weight:700;">${kpi.raw}</div>
            ${note}
        </div>`;
        }).join(''));

        $('#modalDetail').modal('show');
    });

    /* ── Sort ── */
    window.sortTable = function (col) {
        if (sortCol === col) sortOrd = sortOrd === 'desc' ? 'asc' : 'desc';
        else { sortCol = col; sortOrd = 'desc'; }
        currentPage = 1;
        renderTable(filtered);
    };

    /* ── Filter ── */
    function applyFilters(options = {}) {
        const preservePage = !!options.preservePage;
        const previousPage = currentPage;
        const kat = $('#fKategori').val();
        const wil = $('#fWilayah').val();
        const cari = ($('#fCari').val() || '').toLowerCase().trim();

        filtered = DATA.filter((d) => {
            const nama = String((d && d.nama) || '').toLowerCase();
            const kategori = String((d && d.kat) || '');
            const wilayah = String((d && d.wil) || '');

            return (!kat || kategori === kat)
                && (!wil || wilayah === wil)
                && (!cari || nama.includes(cari));
        });

        if (preservePage) {
            const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
            currentPage = Math.min(Math.max(1, previousPage), totalPages);
        } else {
            currentPage = 1;
        }

        renderAll(filtered);
    }

    $('#fKategori,#fWilayah').on('change', applyFilters);
    $('#fCari').on('input', applyFilters);
    // Tombol Filter: trigger applyFilters eksplisit (sama dengan on change, tapi lebih jelas untuk user)
    $('#btnFilter').on('click', function () {
        applyFilters();
    });
    $('#pageSize').on('change', function () {
        pageSize = parseInt($(this).val(), 10) || 10;
        currentPage = 1;
        renderTable(filtered);
    });
    $(document).on('click', '.table-page-btn', function () {
        const target = parseInt($(this).data('page'), 10);
        if (!target || Number.isNaN(target) || target === currentPage) return;
        currentPage = target;
        renderTable(filtered);
    });
    $('#btnReset').on('click', function () {
        $('#fKategori,#fWilayah').val(''); $('#fCari').val('');
        pageSize = parseInt($('#pageSize').val(), 10) || 10;
        currentPage = 1;
        filtered = [...DATA]; renderAll(filtered);
    });

    function syncDataFromBackend(silent = true) {
        if (syncInFlight) {
            return;
        }

        syncInFlight = true;
        const requestSeq = ++dataRequestSequence;

        $.ajax({
            url: API_DATA_URL,
            method: 'GET',
            cache: false,
            data: { months: 12, _ts: Date.now() },
            success: function (res) {
                if (applyBackendPayload(res, { preservePage: true, requestSeq: requestSeq })) {
                    return;
                }

                if (!silent) {
                    alert('Data backend belum tersedia untuk halaman ini.');
                }
            },
            error: function (xhr) {
                if (silent) {
                    return;
                }

                const msg = (xhr.responseJSON && xhr.responseJSON.message)
                    ? xhr.responseJSON.message
                    : 'Gagal memuat data terbaru dari backend.';
                alert(msg);
            },
            complete: function () {
                syncInFlight = false;
            }
        });
    }

    function renderAll(data) { renderTable(data); }
    $('[data-toggle="tooltip"]').tooltip();
    refreshWilayahFilterOptions();
    renderAll(DATA);
    syncDataFromBackend(true);

    window.setInterval(function () {
        if (document.hidden) {
            return;
        }

        syncDataFromBackend(true);
    }, AUTO_SYNC_MS);

});