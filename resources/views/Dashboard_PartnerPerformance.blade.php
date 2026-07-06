{{-- ═══ Dashboard Partner Performance ═══ --}}
@extends('layouts.template')

@section('title', 'dashboard')

@push('css')
<link rel="stylesheet" href="{{ asset('css/Dashboard_PartnerPerformance.css') }}">
@endpush

@section('content')
<div class="container-fluid px-2 px-md-3 px-xl-4">

    {{-- ═══════════════════════════════════════════
         HEADER
    ═══════════════════════════════════════════ --}}
    <div class="db-header">
        <div class="ml-auto">
            <a href="{{ route('analytics.partner-performance.index') }}"
               class="btn btn-sm text-white font-weight-bold db-btn-report">
                <i class="fas fa-table mr-1"></i> Buka Laporan Lengkap
            </a>
        </div>
    </div>

    {{-- ═══════════════════════════════════════════
         VISUALISASI UTAMA — Donut & Bar Chart
    ═══════════════════════════════════════════ --}}
    <div class="row mb-3 align-items-stretch">

        {{-- Donut Kategori Mitra --}}
        <div class="col-xl-4 col-lg-5 col-12 mb-3 d-flex flex-column">
            <div class="db-panel fade-up donut-panel flex-grow-1" style="animation-delay:.05s;">
                <div class="panel-head">
                    <div class="panel-head-left">
                        <div class="panel-icon"><i class="fas fa-chart-pie"></i></div>
                        <div class="min-w-0">
                            <div class="panel-title">Distribusi Kategori Mitra</div>
                            <div class="panel-sub" id="donutSubtitle">Berdasarkan skor hybrid &middot; Periode aktif</div>
                        </div>
                    </div>
                </div>
                <div class="panel-body donut-body">
                    <div class="donut-layout" id="donutLayout">
                        <div class="donut-wrap">
                            <canvas id="chartDonut"></canvas>
                            <div class="donut-center">
                                <div class="donut-center-num" id="donutTotal">-</div>
                                <div class="donut-center-lbl">mitra</div>
                            </div>
                        </div>
                        <div class="donut-legend-grid" id="donutLegend"></div>
                    </div>
                    <div id="donutNoData" class="chart-empty-state mt-2" style="display:none;"></div>
                </div>
            </div>
        </div>

        {{-- Bar Chart — Skor Hybrid Top 10 --}}
        <div class="col-xl-8 col-lg-7 col-12 mb-3 d-flex flex-column">
            <div class="db-panel fade-up bar-panel flex-grow-1" style="animation-delay:.1s;">
                <div class="panel-head">
                    <div class="panel-head-left">
                        <div class="panel-icon"><i class="fas fa-trophy"></i></div>
                        <div class="min-w-0">
                            <div class="panel-title">Top 10 Mitra — Skor Kinerja Tertinggi</div>
                        </div>
                    </div>
                </div>
                <div class="panel-body bar-body" style="padding-bottom:8px;">
                    <div class="bar-chart-wrap" style="height:350px;position:relative;">
                        <canvas id="chartBar"></canvas>
                    </div>
                    <div id="barNoData" class="chart-empty-state" style="display:none;"></div>
                </div>
            </div>
        </div>

    </div>

</div>
@endsection

@push('js')
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/3.9.1/chart.min.js"></script>
<script>
window.DASHBOARD_PP_CONFIG = {
    apiDataUrl: @json(route('analytics.partner-performance.api.data')),
    reportIndexUrl: @json(route('analytics.partner-performance.index'))
};
// Tampilkan info periode di subtitle
(function() {
    var el = document.getElementById('dashboardPeriodLabel');
    if (el) {
        var now = new Date();
        var months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agt','Sep','Okt','Nov','Des'];
        el.textContent = months[now.getMonth()] + ' ' + now.getFullYear();
    }
})();
</script>
<script src="{{ asset('js/Dashboard_PartnerPerformance.js') }}"></script>
@endpush