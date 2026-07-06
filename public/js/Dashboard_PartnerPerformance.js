$(function () {

    /* ═══════════════════════════════════════════════════════════
        Sinkron dengan partner-performance blade
    ═══════════════════════════════════════════════════════════ */
    const DASHBOARD_PP_CONFIG = (window.DASHBOARD_PP_CONFIG && typeof window.DASHBOARD_PP_CONFIG === 'object')
        ? window.DASHBOARD_PP_CONFIG
        : {};
    const API_DATA_URL = DASHBOARD_PP_CONFIG.apiDataUrl || '/analytics/partner-performance/api/data';
    const REPORT_INDEX_URL = DASHBOARD_PP_CONFIG.reportIndexUrl || '/analytics/partner-performance';
    const AUTO_SYNC_MS = 30000;

    let MITRA = [];
    let TOTAL_ACTIVE_MITRA = 0;
    let DATA_STATUS = null;
    let AVG_KPI = {
        total_sales: 0,
        return_rate: 0,
        trans_freq: 0,
    };
    const KPI_LABELS = ['Volume Jual', 'Retur (rendah=baik)', 'Frek. Transaksi'];
    const KPI_KEYS_ORDER = ['total_sales', 'return_rate', 'trans_freq'];

    /* Warna */
    const WA = { A: '#1F7A4D', B: '#1E607F', C: '#9A6B22', D: '#A7472E' };
    const BG = { A: '#E7F4ED', B: '#E7F1F6', C: '#F9F1E4', D: '#FBEDE8' };

    let dashboardSyncInFlight = false;
    let dataRequestSequence = 0;
    let latestAppliedSequence = 0;
    let latestSnapshotHash = '';
    let latestSnapshotTimestamp = 0;

    let donutChart, barChart;

    function toNumber(value, fallback = 0) {
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    }

    function parseNumericFromRaw(rawValue, fallback = 0) {
        const cleaned = String(rawValue ?? '').replace(/[^0-9,.-]/g, '').replace(/,/g, '.');
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : fallback;
    }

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

    function shouldApplyDataPayload(res, requestSeq) {
        if (requestSeq < latestAppliedSequence) {
            return false;
        }

        const snapshotMeta = extractSnapshotMeta(res);
        const incomingTimestamp = parseSnapshotTimestamp(snapshotMeta.generatedAt);

        if (
            latestSnapshotTimestamp > 0
            && incomingTimestamp > 0
            && incomingTimestamp < latestSnapshotTimestamp
        ) {
            return false;
        }

        if (
            latestSnapshotTimestamp > 0
            && incomingTimestamp > 0
            && incomingTimestamp === latestSnapshotTimestamp
            && latestSnapshotHash
            && snapshotMeta.hash
            && snapshotMeta.hash === latestSnapshotHash
            && requestSeq <= latestAppliedSequence
        ) {
            return false;
        }

        return true;
    }

    function applyDataPayload(dataRes, requestSeq) {
        if (!(dataRes && dataRes.success && Array.isArray(dataRes.frontend_data))) {
            return false;
        }

        if (!shouldApplyDataPayload(dataRes, requestSeq)) {
            return false;
        }

        MITRA = normalizeFrontendRows(dataRes.frontend_data);
        DATA_STATUS = (dataRes.data_status && typeof dataRes.data_status === 'object')
            ? dataRes.data_status
            : DATA_STATUS;
        TOTAL_ACTIVE_MITRA = toNumber(
            (dataRes.kpi_meta && dataRes.kpi_meta.total_active_partners)
            || (dataRes.summary && dataRes.summary.total_active_partners),
            MITRA.length
        );
        AVG_KPI = buildAverageKpi(MITRA);

        const snapshotMeta = extractSnapshotMeta(dataRes);
        if (snapshotMeta.hash) {
            latestSnapshotHash = snapshotMeta.hash;
        }

        const incomingTimestamp = parseSnapshotTimestamp(snapshotMeta.generatedAt);
        if (incomingTimestamp > 0) {
            latestSnapshotTimestamp = incomingTimestamp;
        }

        latestAppliedSequence = Math.max(latestAppliedSequence, requestSeq);

        return true;
    }

    function hasScoringData() {
        return !!(DATA_STATUS && DATA_STATUS.flags && DATA_STATUS.flags.ready_for_scoring);
    }

    function normalizeFrontendRows(rows) {
        if (!Array.isArray(rows)) return [];

        return rows.map(row => {
            const kpi = row && typeof row.kpi === 'object' && row.kpi !== null ? row.kpi : {};
            const returnRate = kpi.return_rate || {};
            const totalSales = kpi.total_sales || {};
            const hybrid = Math.max(0, Math.min(1, toNumber(row.hybrid, 0)));
            const perf = toNumber(
                row.sell_through_pct !== undefined ? row.sell_through_pct : row.performance,
                hybrid * 100
            );
            const retur = parseNumericFromRaw(returnRate.raw, 0);
            const terjual = parseInt(String(totalSales.raw || '').replace(/[^0-9]/g, ''), 10) || 0;
            const kat = ['A', 'B', 'C', 'D'].includes(row.kat) ? row.kat : 'D';

            return {
                id: String(row.id ?? row.toko_id ?? ''),
                nama: String(row.nama ?? row.nama_toko ?? '-'),
                wil: String(row.wil ?? row.wilayah ?? '-'),
                kat: kat,
                hybrid: hybrid,
                perf: perf,
                retur: retur,
                terjual: terjual,
                kpi: kpi,
            };
        }).filter(row => row.id !== '');
    }

    function buildAverageKpi(rows) {
        const normalized = normalizeFrontendRows(rows);
        const result = {
            total_sales: 0,
            return_rate: 0,
            trans_freq: 0,
        };

        if (!normalized.length) {
            return result;
        }

        KPI_KEYS_ORDER.forEach((key) => {
            const values = normalized
                .map(row => {
                    const kpi = row && row.kpi ? row.kpi : {};
                    const metric = kpi[key] || null;
                    return metric ? toNumber(metric.pct, null) : null;
                })
                .filter(value => value !== null);

            if (!values.length) {
                result[key] = 0;
                return;
            }

            result[key] = Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
        });

        return result;
    }

    function loadDashboardData() {
        if (dashboardSyncInFlight) {
            return $.Deferred().resolve().promise();
        }

        dashboardSyncInFlight = true;
        const requestSeq = ++dataRequestSequence;
        const ts = Date.now();

        const dataRequest = $.ajax({
            url: API_DATA_URL,
            method: 'GET',
            cache: false,
            data: { months: 12, _ts: ts },
        });

        return dataRequest.done((dataRes) => {
            if (applyDataPayload(dataRes, requestSeq)) {
                renderAll();
            }
        }).always(() => {
            dashboardSyncInFlight = false;
        });
    }

    /* ── Navigasi ke Report PP ── */
    window.goToReport = function (kat, sortBy) {
        let url = REPORT_INDEX_URL;
        const params = [];
        if (kat) params.push('kategori=' + kat);
        if (sortBy) params.push('sort=' + sortBy);
        if (params.length) url += '?' + params.join('&');
        window.location.href = url;
    };

    /* ═══════════════════════════════════════════════════════════
       PERHITUNGAN ANALITIK
    ═══════════════════════════════════════════════════════════ */
    function calcMovingAverage(data, n) {
        const result = new Array(data.length).fill(null);
        for (let i = n - 1; i < data.length; i++) {
            const window = data.slice(i - n + 1, i + 1);
            if (window.some(v => v === null)) continue;
            result[i] = parseFloat((window.reduce((s, v) => s + v, 0) / n).toFixed(2));
        }
        return result;
    }

    function calcLeastSquare(data, totalLen) {
        const actualData = data.map((v, i) => v !== null ? { x: i + 1, y: v } : null).filter(Boolean);
        const n = actualData.length;
        if (n < 2) {
            return Array.from({ length: totalLen }, () => null);
        }
        const sx = actualData.reduce((s, d) => s + d.x, 0);
        const sy = actualData.reduce((s, d) => s + d.y, 0);
        const sxy = actualData.reduce((s, d) => s + d.x * d.y, 0);
        const sx2 = actualData.reduce((s, d) => s + d.x * d.x, 0);
        const denominator = (n * sx2 - sx * sx);
        if (denominator === 0) {
            return Array.from({ length: totalLen }, () => null);
        }

        const b = (n * sxy - sx * sy) / denominator;
        const a = (sy - b * sx) / n;
        // Hasilkan seluruh garis tren (termasuk posisi forecast)
        return Array.from({ length: totalLen }, (_, i) => parseFloat((a + b * (i + 1)).toFixed(2)));
    }


    function calcForecast(data, lsTrend) {
        // Ambil nilai terakhir aktual sebagai titik sambung
        const lastActualIdx = data.map((v, i) => v !== null ? i : -1).filter(i => i >= 0).pop();
        if (lastActualIdx === undefined) {
            return new Array(data.length).fill(null);
        }

        const result = new Array(data.length).fill(null);
        // Titik sambung: nilai aktual terakhir
        result[lastActualIdx] = data[lastActualIdx];
        // Proyeksikan ke indeks berikutnya menggunakan tren LS
        for (let i = lastActualIdx + 1; i < data.length; i++) {
            const trendValue = lsTrend[i];
            if (trendValue === null || trendValue === undefined || Number.isNaN(trendValue)) {
                result[i] = null;
                continue;
            }

            result[i] = Math.min(100, Math.max(0, trendValue));
        }
        return result;
    }



    /* ═══════════════════════════════════════════════════════════
       DONUT CHART
    ═══════════════════════════════════════════════════════════ */
    function buildDonutSubtitle() {
        // Subtitle dinamis: "Berdasarkan skor hybrid · Histori YYYY dan berlanjut ke YYYY"
        const now = new Date();
        const year = now.getFullYear();
        const prevYear = year - 1;
        const el = document.getElementById('donutSubtitle');
        if (el) {
            el.textContent = `Berdasarkan skor hybrid \u00b7 Histori ${prevYear} dan berlanjut ke ${year}`;
        }
    }

    function renderDonut() {
        const canScore = hasScoringData();
        const cnt = { A: 0, B: 0, C: 0, D: 0 };
        MITRA.forEach(d => cnt[d.kat]++);
        const totalActive = TOTAL_ACTIVE_MITRA > 0 ? TOTAL_ACTIVE_MITRA : MITRA.length;
        const totalSafe = totalActive > 0 ? totalActive : 1;
        $('#donutTotal').text(totalActive);

        buildDonutSubtitle();

        if (!canScore) {
            if (donutChart) {
                donutChart.destroy();
                donutChart = null;
            }
            $('#donutLegend').empty();
            $('#donutNoData').hide().empty();
            return;
        }

        $('#donutNoData').hide();

        const legCfg = [
            { k: 'A', lbl: 'Kategori A', desc: 'Prioritas utama pengiriman' },
            { k: 'B', lbl: 'Kategori B', desc: 'Pantau & pertahankan' },
            { k: 'C', lbl: 'Kategori C', desc: 'Kurangi volume kiriman' },
            { k: 'D', lbl: 'Kategori D', desc: 'Tahan pengiriman sementara' },
        ];

        $('#donutLegend').html(legCfg.map(c => {
            const pct = ((cnt[c.k] / totalSafe) * 100).toFixed(0);
            return `
        <div class="donut-leg-item"
             style="background:${BG[c.k]}; border-color:${BG[c.k]};"
             id="leg${c.k}"
             role="button"
             title="Klik untuk melihat mitra kategori ${c.k}"
             onclick="goToReport('${c.k}')">
            <div class="donut-leg-name" style="color:${WA[c.k]};">
                <span class="donut-leg-dot" style="background:${WA[c.k]};"></span>
                ${c.lbl}
            </div>
            <div class="donut-leg-count" style="color:${WA[c.k]};">${cnt[c.k]}</div>
            <div class="donut-leg-pct" style="color:${WA[c.k]};">${pct}% dari total mitra</div>
            <div class="donut-leg-desc" style="color:${WA[c.k]};">${c.desc}</div>
        </div>`;
        }).join(''));

        if (donutChart) donutChart.destroy();
        const ctx = document.getElementById('chartDonut');
        donutChart = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: ['Kategori A', 'Kategori B', 'Kategori C', 'Kategori D'],
                datasets: [{
                    data: [cnt.A, cnt.B, cnt.C, cnt.D],
                    backgroundColor: [WA.A + 'CC', WA.B + 'CC', WA.C + 'CC', WA.D + 'CC'],
                    hoverBackgroundColor: [WA.A, WA.B, WA.C, WA.D],
                    borderWidth: 3,
                    borderColor: '#fff',
                    hoverOffset: 10,
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '68%',
                animation: { animateRotate: true, duration: 600 },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#fff',
                        titleColor: '#1A1A18',
                        bodyColor: '#6B6B66',
                        borderColor: '#ECEAE4',
                        borderWidth: 1,
                        padding: 10,
                        callbacks: {
                            label: ctx => {
                                const pct = ((ctx.parsed / totalSafe) * 100).toFixed(1);
                                return ` ${ctx.parsed} mitra \u2014 ${pct}%`;
                            },
                            title: ctx => {
                                const map = {
                                    'Kategori A': 'Top 25% ranking hybrid periode ini',
                                    'Kategori B': 'Top 26\u201350% ranking hybrid periode ini',
                                    'Kategori C': 'Top 51\u201375% ranking hybrid periode ini',
                                    'Kategori D': 'Bottom 25% ranking hybrid periode ini'
                                };
                                return map[ctx[0].label] || ctx[0].label;
                            }
                        }
                    }
                },
                onClick: (evt, el) => {
                    if (!el.length) return;
                    goToReport(['A', 'B', 'C', 'D'][el[0].index]);
                }
            }
        });
    }

    /* ═══════════════════════════════════════════════════════════
       BAR CHART — Skor Hybrid Top 10
    ═══════════════════════════════════════════════════════════ */
    function renderBar() {
        const canScore = hasScoringData();
        const sorted = [...MITRA].sort((a, b) => b.hybrid - a.hybrid).slice(0, 10);

        if (barChart) {
            barChart.destroy();
            barChart = null;
        }

        if (!canScore || !sorted.length) {
            $('#chartBar').hide();
            $('#barNoData').hide().empty();
            return;
        }

        $('#barNoData').hide();
        $('#chartBar').show();

        const katLabel = {
            A: 'Kinerja Sangat Baik',
            B: 'Kinerja Baik',
            C: 'Perlu Perhatian',
            D: 'Berisiko'
        };

        // Bar lebih tebal karena canvas sekarang full-width 420px
        const itemCount = sorted.length;
        const barThickness = itemCount <= 5 ? 40 : itemCount <= 8 ? 34 : 28;

        const ctx = document.getElementById('chartBar');
        barChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: sorted.map(d => {
                    const name = d.nama || '-';
                    return name.length > 18 ? name.substring(0, 17) + '\u2026' : name;
                }),
                datasets: [{
                    label: 'Skor Hybrid (%)',
                    data: sorted.map(d => Math.round(d.hybrid * 100)),
                    backgroundColor: sorted.map(d => WA[d.kat] + 'BB'),
                    hoverBackgroundColor: sorted.map(d => WA[d.kat]),
                    borderRadius: 5,
                    borderSkipped: false,
                    barThickness: barThickness,
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 500 },
                layout: { padding: { right: 4 } },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#fff',
                        titleColor: '#1A1A18',
                        bodyColor: '#6B6B66',
                        borderColor: '#ECEAE4',
                        borderWidth: 1,
                        padding: 10,
                        callbacks: {
                            title: ctx => sorted[ctx[0].dataIndex].nama || '-',
                            label: ctx => {
                                const d = sorted[ctx.dataIndex];
                                // return_rate sudah berupa angka persen dari backend
                                // tampilkan dengan label eksplisit agar tidak ambigu
                                const returLabel = d.retur !== undefined
                                    ? ` Tingkat Retur: ${d.retur}%`
                                    : ` Tingkat Retur: -`;
                                return [
                                    ` Skor Kinerja (Hybrid): ${ctx.parsed.x}%`,
                                    ` Kategori: ${d.kat} \u2014 ${katLabel[d.kat] || d.kat}`,
                                    ` Wilayah: ${d.wil || '-'}`,
                                    returLabel,
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        min: 0,
                        max: 100,
                        grid: { color: '#F5F3EE', drawTicks: false },
                        border: { display: false },
                        ticks: {
                            font: { size: 10 },
                            color: '#9B9B96',
                            callback: v => v + '%',
                            maxTicksLimit: 6,
                        },
                        title: {
                            display: true,
                            text: 'Skor Hybrid (%)',
                            font: { size: 10 },
                            color: '#9B9B96',
                            padding: { top: 4 }
                        }
                    },
                    y: {
                        grid: { display: false },
                        border: { display: false },
                        ticks: {
                            font: { size: 11 },
                            color: '#444',
                            padding: 6,
                        }
                    }
                },
                onClick: (evt, el) => {
                    if (!el.length) return;
                    const name = sorted[el[0].index].nama || '';
                    window.location.href = `${REPORT_INDEX_URL}?search=${encodeURIComponent(name)}`;
                }
            }
        });
    }






    /* ── Animasi stagger ── */
    function stagger() {
        $('.fade-up').each(function (i) {
            $(this).css({ 'animation-delay': (i * 0.07) + 's', 'animation-fill-mode': 'both' });
        });
    }

    function renderAll() {
        renderDonut();
        renderBar();
    }

    $('[data-toggle="tooltip"]').tooltip();
    stagger();
    renderAll();

    loadDashboardData();

    window.setInterval(function () {
        if (document.hidden) {
            return;
        }

        loadDashboardData();
    }, AUTO_SYNC_MS);


    /* ── test new 4 ── */
});