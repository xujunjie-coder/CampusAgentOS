/** Statistics reports: three views, explicit scopes, on-demand charts and PNG exports. */
(function () {
    'use strict';
    var C = window.Console, K = window.ChartKit;
    var state = {days: 14, tab: 'overview', source: 'rank', live: false, sse: null,
        snap: null, request: 0, busy: false, visible: {collect: true, messages: false, tokens: false}};
    var RISK_COLORS = {high: '#c41230', watch: '#d97706', normal: '#16baaa', error: '#64748b'};
    var LEGEND = [
        {key: 'collect', label: '采集条目', color: '#16baaa'},
        {key: 'messages', label: '对话消息', color: '#1e9fff'},
        {key: 'tokens', label: '模型 Token（右轴）', color: '#d97706'}
    ];
    var CHARTS = {
        trend: ['chartTrend', '运行趋势', 'overview'], source: ['chartSource', '信源采集分布', 'collection'],
        keywords: ['chartKeywords', '采集热词Top16', 'collection'], risk: ['chartRisk', '风险等级构成', 'risk'],
        risktrend: ['chartRiskTrend', '风险走势', 'risk']
    };
    function id(name) { return document.getElementById(name); }
    function each(selector, fn) { Array.prototype.forEach.call(document.querySelectorAll(selector), fn); }
    function metric(name, value, unit) { id(name).innerHTML = C.fmtNum(value || 0) + '<small>' + unit + '</small>'; }
    function status(text) { id('liveText').textContent = text; }
    function error(text) { id('reportError').textContent = text || ''; id('reportError').hidden = !text; }
    function exportState() {
        each('[data-export],#btnExportAll', function (btn) { btn.disabled = !state.snap || state.busy; });
    }
    function busy(on) {
        state.busy = on; id('btnRefresh').disabled = on;
        id('btnRefresh').textContent = on ? '刷新中…' : '刷新';
        id('panel-overview').setAttribute('aria-busy', String(on)); exportState();
    }
    function sum(rows, key) { return (rows || []).reduce(function (n, r) { return n + Number(r[key] || 0); }, 0); }
    function hasData(key, snap) {
        if (!snap) { return false; }
        if (key === 'trend') { return (snap.trend || []).length && LEGEND.some(function (l) { return state.visible[l.key]; }); }
        if (key === 'risk') { return sum(snap.by_risk, 'count') > 0; }
        if (key === 'source') { return sum(snap.by_source, 'count') > 0; }
        if (key === 'keywords') { return sum(snap.keywords, 'count') > 0; }
        return ((snap.risk_trend || {}).series || []).some(function (s) { return (s.data || []).some(function (v) { return v > 0; }); });
    }
    function renderTrend(target, snap) {
        var rows = snap.trend || [], theme = K.theme(false), tokenOn = state.visible.tokens;
        var axes = [{type: 'value', name: '条', minInterval: 1, axisLabel: {color: theme.sub},
            splitLine: {lineStyle: {color: '#eeeeee'}}, axisLine: {show: false}}];
        if (tokenOn) { axes.push({type: 'value', name: 'Token', axisLabel: {color: theme.sub}, splitLine: {show: false}}); }
        K.setOption(target, {
            animation: false, backgroundColor: 'transparent', textStyle: {fontFamily: 'sans-serif', color: '#666'},
            tooltip: {trigger: 'axis', valueFormatter: function (v, index) { return C.fmtNum(v); }},
            grid: {left: 48, right: tokenOn ? 65 : 24, top: 30, bottom: 32},
            xAxis: {type: 'category', boundaryGap: false, data: rows.map(function (r) { return (r.date || '').slice(5); }),
                axisLine: {lineStyle: {color: '#ddd'}}, axisTick: {show: false}, axisLabel: {color: '#888'}},
            yAxis: axes,
            series: LEGEND.filter(function (l) { return state.visible[l.key]; }).map(function (l) {
                return {name: l.label, type: 'line', smooth: false, showSymbol: rows.length === 1, symbolSize: 5,
                    yAxisIndex: l.key === 'tokens' ? 1 : 0, lineStyle: {width: 2, color: l.color},
                    itemStyle: {color: l.color}, data: rows.map(function (r) { return r[l.key] || 0; }),
                    tooltip: {valueFormatter: function (v) { return C.fmtNum(v) + (l.key === 'tokens' ? ' Token' : ' 条'); }}};
            })
        });
    }
    function renderChart(key, target, snap) {
        // Clear/dispose first so a newly empty response cannot leave an old chart behind.
        K.dispose(target); K.clearEmpty(target);
        if (!hasData(key, snap)) {
            K.empty(target, key === 'trend' && snap && (snap.trend || []).length ? '请至少选择一项趋势指标' : '暂无统计数据');
            return;
        }
        if (key === 'trend') { renderTrend(target, snap); }
        else if (key === 'risk') {
            K.renderPie(target, {data: (snap.by_risk || []).map(function (r) {
                return {name: r.label, value: r.count || 0, color: RISK_COLORS[r.level]};
            }), radius: ['43%', '66%'], center: ['37%', '50%'], legendOrient: 'vertical', legendRight: 8});
            var pie = K.init(target);
            pie.setOption({graphic: {type: 'text', x: pie.getWidth() * 0.37, y: pie.getHeight() * 0.46,
                style: {text: C.fmtNum(sum(snap.by_risk, 'count')) + '\n分析记录', textAlign: 'center',
                    fontSize: 16, lineHeight: 24, fill: '#666'}, silent: true}});
        } else if (key === 'source') {
            var rows = (snap.by_source || []).map(function (r) { return {name: r.source_name, value: r.count, color: '#16baaa'}; });
            if (state.source === 'pie') { K.renderPie(target, {data: rows.map(function (r, i) {return {name:r.name,value:r.value,color:K.palette(i,false)};}), radius: ['42%', '66%'], center: ['38%', '50%']}); }
            else { K.renderRankBar(target, {data: rows, suffix: ' 条', barMaxWidth: 16}); }
        } else if (key === 'keywords') {
            K.renderRankBar(target, {data: (snap.keywords || []).slice(0, 16).map(function (r) {
                return {name: r.keyword, value: r.count, color: '#16baaa'};
            }), suffix: ' 次', barMaxWidth: 12});
        } else {
            var rt = snap.risk_trend || {};
            K.renderBar(target, {categories: (rt.dates || []).map(function (d) { return d.slice(5); }),
                series: (rt.series || []).map(function (s) { return {name: s.label, data: s.data, color: RISK_COLORS[s.key]}; }),
                stack: true, legend: true, barMaxWidth: 28});
        }
        var inst = K.init(target);
        if (inst) {
            inst.setOption({animation: false});
            if (key === 'keywords' || (key === 'source' && state.source === 'rank')) {
                inst.setOption({series: [{data: inst.getOption().series[0].data.map(function (d) {
                    return {value: d.value, itemStyle: {color: '#16baaa', borderRadius: 0}};
                })}]});
            }
            inst.resize();
        }
    }
    function renderActive() {
        Object.keys(CHARTS).forEach(function (key) {
            if (CHARTS[key][2] !== state.tab) { return; }
            var target = id(CHARTS[key][0]);
            if (!state.snap) { K.dispose(target); K.empty(target, state.busy ? '加载中…' : '数据暂不可用，请重试刷新'); }
            else { renderChart(key, target, state.snap); }
        });
    }
    function safeUrl(value) {
        try { var u = new URL(value, location.href); return /^https?:$/.test(u.protocol) ? u.href : ''; }
        catch (_) { return ''; }
    }
    function renderTable(items) {
        id('latestBody').innerHTML = (items || []).slice(0, 10).map(function (r) {
            var title = C.esc(r.title || '（无标题）'), url = r.url && safeUrl(r.url);
            return '<tr><td>' + (url ? '<a title="' + title + '" href="' + C.esc(url) + '" target="_blank" rel="noopener noreferrer">' + title + '</a>' : title) +
                '</td><td>' + C.esc(r.source_name || '—') + '</td><td>' + C.esc(C.fmtTime(r.collected_at)) + '</td></tr>';
        }).join('') || '<tr><td colspan="3">暂无采集记录</td></tr>';
    }
    function apply(snap) {
        if (!snap || Number(snap.days) !== state.days) { throw new Error('报表范围与请求不一致'); }
        state.snap = snap;
        var ov = snap.overview || {}, wh = ov.warehouse || {}, token = ov.token || {}, risk = (ov.risk || {}).counts || {};
        metric('kpiCollect', ov.collect_total, '条'); metric('kpiWarehouse', typeof wh === 'object' ? wh.done : wh, '篇');
        metric('kpiCalls', token.call_count, '次'); metric('kpiActive', ov.active_sessions, '个');
        metric('kpiRisk', risk.high, '条'); metric('kpiWatch', risk.watch, '条');
        id('kpiCollectSub').textContent = '今日 ' + C.fmtNum(ov.collect_today || 0);
        id('kpiWarehouseSub').textContent = '失败 ' + C.fmtNum(wh.failed || 0);
        id('kpiTokenSub').textContent = 'Token ' + C.fmtNum(token.token_total || 0);
        id('kpiUserSub').textContent = '用户 ' + C.fmtNum(ov.users || 0);
        id('genTime').textContent = snap.generated_at || '—';
        error(''); busy(false); renderTable(snap.recent_items); renderActive();
    }
    function load(notify) {
        var request = ++state.request, days = state.days;
        busy(true); error(''); renderActive();
        return C.api('GET', '/api/stats/snapshot?days=' + days).then(function (res) {
            if (request !== state.request || days !== state.days) { return; }
            if (!res.snapshot) { throw new Error('返回数据缺少快照'); }
            apply(res.snapshot);
            if (!state.live) { status('手动刷新'); }
            if (notify) { C.toast('已刷新', 'ok'); }
        }).catch(function (err) {
            if (request !== state.request) { return; }
            error('刷新失败：' + err.message + (state.snap ? '。当前保留上次成功数据，请重试刷新。' : '。请重试刷新。'));
            if (!state.live) { status('刷新失败'); }
            busy(false); renderActive();
            if (!state.snap) { id('latestBody').innerHTML = '<tr><td colspan="3">数据加载失败，请重试刷新</td></tr>'; }
        });
    }
    function stopLive() {
        if (state.sse) { state.sse.close(); state.sse = null; }
        status('手动刷新');
    }
    function startLive() {
        stopLive(); status('连接中，等待更新');
        if (!window.EventSource) { status('当前浏览器不支持自动更新'); state.live = false; id('liveSwitch').checked = false; return; }
        var es = new EventSource('/api/stats/stream?interval=15&days=' + state.days);
        state.sse = es;
        function event(e) {
            if (state.sse !== es) { return; }
            try {
                var snap = JSON.parse(e.data);
                // Ignore in-flight HTTP responses older than this successful push.
                apply(snap); state.request++; status('自动更新中');
            } catch (_) { error('自动更新数据无效，请刷新重试'); }
        }
        es.addEventListener('bootstrap', event); es.addEventListener('snapshot', event);
        es.onopen = function () { if (state.sse === es) { status('已连接，等待更新'); } };
        es.onerror = function () { if (state.sse === es) { status('连接中断，自动重试'); } };
    }
    function selectTab(name, focus) {
        state.tab = name;
        each('[data-tab]', function (btn) {
            var selected = btn.dataset.tab === name;
            btn.setAttribute('aria-selected', String(selected)); btn.tabIndex = selected ? 0 : -1;
            id('panel-' + btn.dataset.tab).hidden = !selected;
            if (selected && focus) { btn.focus(); }
        });
        id('rangeSeg').hidden = name !== 'overview';
        id('rangeLabel').textContent = name === 'overview' ? '趋势范围' : name === 'collection' ? '累计采集' : '风险统计';
        renderActive();
    }
    function exportOne(key) {
        if (!state.snap || state.busy) { return; }
        if (!hasData(key, state.snap)) { C.toast(CHARTS[key][1] + '暂无数据可导出'); return; }
        // Dedicated sized canvas lets hidden tabs export without changing the visible view.
        var stage = document.createElement('div');
        stage.style.cssText = 'position:fixed;left:-10000px;top:0;width:960px;height:540px;';
        document.body.appendChild(stage);
        try {
            renderChart(key, stage, state.snap);
            var scope = key === 'trend' ? '近' + state.days + '日' : key === 'risktrend' ? '近7日' : '累计';
            var inst = K.init(stage);
            inst.setOption({title: {text: CHARTS[key][1] + ' · ' + scope, left: 'center', top: 0, textStyle: {fontSize: 15, color: '#333'}}});
            if (key === 'trend' || key === 'keywords' || (key === 'source' && state.source === 'rank')) {
                inst.setOption({grid: {top: 48}});
            } else if (key === 'risktrend') {
                inst.setOption({grid: {top: 70}, legend: {top: 34}});
            }
            if (!K.exportPng(stage, CHARTS[key][1] + '-' + scope + '.png', false)) { throw new Error('图表不可用'); }
        } catch (_) { C.toast('图表导出失败，请重试', 'error'); }
        finally { K.dispose(stage); stage.remove(); }
    }
    function boot() {
        id('trendLegend').innerHTML = LEGEND.map(function (l) { return '<label><input type="checkbox" data-key="' + l.key + '"' + (state.visible[l.key] ? ' checked' : '') + '><i style="background:' + l.color + '"></i>' + l.label + '</label>'; }).join('');
        each('#trendLegend input', function (box) { box.addEventListener('change', function () { state.visible[box.dataset.key] = box.checked; renderActive(); }); });
        each('[data-tab]', function (btn) {
            btn.addEventListener('click', function () { selectTab(btn.dataset.tab); });
            btn.addEventListener('keydown', function (e) {
                var names = ['overview', 'collection', 'risk'], index = names.indexOf(state.tab);
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) < 0) { return; }
                e.preventDefault(); selectTab(names[e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (index + (e.key === 'ArrowRight' ? 1 : 2)) % 3], true);
            });
        });
        each('#rangeSeg button', function (btn) { btn.addEventListener('click', function () {
            if (Number(btn.dataset.days) === state.days) { return; }
            state.days = Number(btn.dataset.days); state.snap = null;
            each('#rangeSeg button', function (b) { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
            load(false); if (state.live) { startLive(); }
        }); });
        each('#sourceType button', function (btn) { btn.addEventListener('click', function () {
            state.source = btn.dataset.type;
            each('#sourceType button', function (b) { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); }); renderActive();
        }); });
        id('btnRefresh').addEventListener('click', function () { load(true); });
        id('liveSwitch').addEventListener('change', function () { state.live = this.checked; if (state.live) { startLive(); } else { stopLive(); } });
        each('[data-export]', function (btn) { btn.addEventListener('click', function () { exportOne(btn.dataset.export); id('exportMenu').open = false; }); });
        id('btnExportAll').addEventListener('click', function () { Object.keys(CHARTS).forEach(exportOne); id('exportMenu').open = false; });
        document.addEventListener('click', function (e) { if (!id('exportMenu').contains(e.target)) { id('exportMenu').open = false; } });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && id('exportMenu').open) { id('exportMenu').open = false; id('exportMenu').querySelector('summary').focus(); } });
        window.addEventListener('beforeunload', stopLive);
        load(false);
    }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', boot); } else { boot(); }
})();
