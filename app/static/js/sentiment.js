/** Opinion workspace: latest-100 result scope, explicit analysis actions and live updates. */
(function () {
    'use strict';
    var C = window.Console, K = window.ChartKit;
    var LABELS = {high: '高风险', watch: '关注', normal: '常规', error: '待重试'};
    var COLORS = {high: '#c41230', watch: '#d97706', normal: '#16baaa', error: '#64748b'};
    var state = {rows: [], level: '', qqOnly: false, expanded: new Set(), ws: null, retryTimer: null,
        retries: 0, closing: false, knownHigh: new Set(), firstPush: true, sound: false, notify: false,
        notifyRequest: 0, analyzing: false, trendRequest: 0, trendTimer: null, hasTrend: false};
    function id(name) { return document.getElementById(name); }
    function each(selector, fn) { Array.prototype.forEach.call(document.querySelectorAll(selector), fn); }
    function safeUrl(value) {
        if (!value) { return ''; }
        try { var u = new URL(value, location.href); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (_) { return ''; }
    }
    function readInitial() {
        return Array.prototype.map.call(id('riskStream').querySelectorAll('[data-id]'), function (el) {
            return {id: el.dataset.id, level: el.dataset.level, source_name: el.dataset.source, reviewed_at: el.dataset.time,
                url: el.dataset.url, title: el.querySelector('h3').textContent,
                reason: el.querySelector('.sentiment-full-reason').textContent,
                evidence: el.querySelector('blockquote') ? el.querySelector('blockquote').textContent : ''};
        });
    }
    function rowHtml(r) {
        var key = String(r.id), level = r.level, title = r.title || '（无标题）', url = safeUrl(r.url);
        return '<article class="sentiment-row" data-id="' + C.esc(key) + '" data-level="' + C.esc(level) + '">' +
            '<span class="sentiment-badge ' + level + '">' + LABELS[level] + '</span><div class="sentiment-row-main">' +
            '<h3>' + C.esc(title) + '</h3><p class="sentiment-meta">' + C.esc(r.source_name || '未知信源') + ' · ' + C.esc(C.fmtTime(r.reviewed_at)) + '</p>' +
            '<p class="sentiment-excerpt">' + C.esc(r.reason || '暂无分析说明') + '</p>' +
            '<details class="sentiment-detail"' + (state.expanded.has(key) ? ' open' : '') + '><summary>' + (level === 'error' ? '查看失败原因' : '查看分析') + '</summary>' +
            '<div class="sentiment-detail-content"><h4>' + (level === 'error' ? '失败原因' : '分析说明') + '</h4><p class="sentiment-full-reason">' + C.esc(r.reason || '暂无分析说明') + '</p>' +
            (r.evidence ? '<h4>原文依据</h4><blockquote>' + C.esc(r.evidence) + '</blockquote>' : '') + '</div></details></div>' +
            (url ? '<a class="sentiment-original" href="' + C.esc(url) + '" title="打开原文：' + C.esc(title) + '" target="_blank" rel="noopener noreferrer">原文 ↗</a>' : '') + '</article>';
    }
    function render() {
        var sourceRows = state.rows.filter(function (r) { return !state.qqOnly || (r.source_name || '').indexOf('QQ频道 · ') === 0; });
        var counts = {all: sourceRows.length, high: 0, watch: 0, normal: 0, error: 0};
        sourceRows.forEach(function (r) { if (r.level in LABELS) { counts[r.level]++; } });
        each('[data-count]', function (el) { el.textContent = counts[el.dataset.count]; });
        each('#levelFilter button', function (btn) {
            var selected = btn.dataset.level === state.level;
            btn.classList.toggle('is-active', selected); btn.setAttribute('aria-pressed', String(selected));
        });
        id('totalCount').textContent = state.rows.length;
        id('listScope').textContent = (state.qqOnly ? '仅 QQ 频道 · ' : '最新 ') + sourceRows.length + ' 条 · 最多 100 条';
        var visible = sourceRows.filter(function (r) { return !state.level || r.level === state.level; });
        var box = id('riskStream'), scroll = box.scrollTop, focused = document.activeElement;
        var focusRow = focused && focused.closest('.sentiment-row');
        var focusId = focusRow && focusRow.dataset.id;
        var focusSelector = focused && focused.matches('summary') ? 'summary' : '.sentiment-original';
        box.innerHTML = visible.map(rowHtml).join('') || '<div class="sentiment-empty">' +
            (state.level || state.qqOnly ? '当前筛选下暂无记录' : '暂无分析记录，可先<a href="/collect">去采集</a>。') + '</div>';
        box.scrollTop = scroll;
        if (focusId) {
            Array.prototype.some.call(box.querySelectorAll('[data-id]'), function (el) {
                if (el.dataset.id === focusId) { var link = el.querySelector(focusSelector); if (link) { link.focus({preventScroll: true}); } return true; } return false;
            });
        }
    }
    function beep() {
        try {
            var Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) { return; }
            var ctx = new Audio(), osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.frequency.value = 880; gain.gain.value = 0.12; osc.connect(gain); gain.connect(ctx.destination);
            osc.start(); setTimeout(function () { osc.stop(); ctx.close(); }, 260);
        } catch (_) { /* Browser audio policy may require a user gesture. */ }
    }
    function setSound(on, preview) {
        state.sound = on;
        try { localStorage.setItem('ck_sentiment_sound', on ? '1' : '0'); } catch (_) {}
        id('soundToggle').setAttribute('aria-pressed', String(on));
        id('soundToggle').querySelector('span').textContent = on ? '开启' : '关闭';
        if (on && preview) { beep(); }
    }
    function notifyState(on, message) {
        state.notify = on; id('notifyToggle').setAttribute('aria-pressed', String(on));
        id('notifyToggle').querySelector('span').textContent = on ? '开启' : '关闭';
        id('notifyStatus').textContent = message || '仅在新增高风险线索时提醒';
    }
    function toggleNotify() {
        var request = ++state.notifyRequest;
        if (state.notify) { notifyState(false); return; }
        if (!window.Notification) { notifyState(false, '当前浏览器不支持桌面通知'); return; }
        if (Notification.permission === 'denied') { notifyState(false, '浏览器已拒绝通知权限，请在站点设置中调整'); return; }
        if (Notification.permission === 'granted') { notifyState(true); return; }
        id('notifyToggle').disabled = true;
        Promise.resolve().then(function () { return Notification.requestPermission(); }).then(function (permission) {
            if (request === state.notifyRequest) { notifyState(permission === 'granted', permission === 'granted' ? '' : '桌面通知未授权'); }
        }).catch(function () { notifyState(false, '申请通知权限失败，请重试'); }).finally(function () { id('notifyToggle').disabled = false; });
    }
    function detectHigh(rows) {
        var fresh = rows.filter(function (r) { return r.level === 'high' && !state.knownHigh.has(String(r.id)); });
        rows.forEach(function (r) { if (r.level === 'high') { state.knownHigh.add(String(r.id)); } });
        if (state.firstPush || !fresh.length) { state.firstPush = false; return; }
        if (state.sound) { beep(); }
        // Keep untrusted titles out of layer.msg's HTML sink.
        C.toast('新增 ' + fresh.length + ' 条高风险线索，请核验原文');
        if (state.notify && window.Notification && Notification.permission === 'granted') {
            try { new Notification('智能舆情 · 高风险线索', {body: fresh.length + ' 条新线索，最新：' + (fresh[0].title || ''), tag: 'campus-risk-' + fresh[0].id}); } catch (_) {}
        }
        var ids = new Set(fresh.map(function (r) { return String(r.id); }));
        each('#riskStream [data-id]', function (el) { if (ids.has(el.dataset.id)) { el.classList.add('is-new'); } });
    }
    function qqCounts(data) {
        if (!data) { return; }
        id('qqTotal').textContent = C.fmtNum(data.total || 0); id('qqPending').textContent = C.fmtNum(data.pending || 0); id('qqError').textContent = C.fmtNum(data.error || 0);
    }
    function wsStatus(connected, text, reconnect) {
        id('wsFlag').classList.toggle('is-on', connected); id('wsText').textContent = text; id('btnReload').hidden = !reconnect;
    }
    function connect() {
        clearTimeout(state.retryTimer); state.retryTimer = null;
        var old = state.ws; state.ws = null;
        if (old) { old.close(); }
        if (state.closing) { return; }
        wsStatus(false, '连接中', false);
        var ws;
        try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/admin/sentiment'); }
        catch (_) { wsStatus(false, '连接失败，请重连', true); return; }
        state.ws = ws;
        ws.onopen = function () { if (state.ws === ws) { state.retries = 0; wsStatus(true, '已连接，等待数据', false); } };
        ws.onmessage = function (event) {
            if (state.ws !== ws) { return; }
            var payload;
            try { payload = JSON.parse(event.data); } catch (_) { wsStatus(false, '推送数据无效，保留上次结果', true); return; }
            if (!payload || !Array.isArray(payload.reviews) || !payload.reviews.every(function (r) { return r && r.id != null && Object.prototype.hasOwnProperty.call(LABELS, r.level); })) {
                wsStatus(false, '推送数据无效，保留上次结果', true); return;
            }
            state.rows = payload.reviews.slice(0, 100);
            var ids = new Set(state.rows.map(function (r) {return String(r.id);}));
            state.expanded.forEach(function (key) {if (!ids.has(key)) {state.expanded.delete(key);}});
            qqCounts(payload.qq_status); render(); detectHigh(state.rows); wsStatus(true, '实时连接正常', false);
            clearTimeout(state.trendTimer); state.trendTimer = setTimeout(loadTrend, 300);
        };
        ws.onerror = function () { if (state.ws === ws) { wsStatus(false, '连接异常，等待重连', true); } };
        ws.onclose = function () {
            if (state.ws !== ws || state.closing) { return; }
            if (state.retries < 8) {
                state.retries++; wsStatus(false, '连接已断开，自动重试中', true);
                state.retryTimer = setTimeout(connect, 2500);
            } else { wsStatus(false, '连接已断开，请手动重连', true); }
        };
    }
    function loadTrend() {
        var request = ++state.trendRequest;
        id('trendStatus').textContent = state.hasTrend ? '正在更新…' : '正在加载…'; id('btnTrendRetry').hidden = true;
        return C.api('GET', '/api/stats/snapshot?days=7').then(function (res) {
            if (request !== state.trendRequest) { return; }
            var snap = res.snapshot;
            if (!snap || !snap.risk_trend) { throw new Error('缺少走势数据'); }
            var rt = snap.risk_trend;
            K.dispose('#chartRiskTrend'); K.clearEmpty('#chartRiskTrend');
            var hasValues = (rt.series || []).some(function (s) { return (s.data || []).some(function (v) {return v > 0;}); });
            if (!hasValues) { K.empty('#chartRiskTrend', '近 7 日暂无分析记录'); }
            else {
                K.renderBar('#chartRiskTrend', {categories: (rt.dates || []).map(function (d) {return d.slice(5);}),
                    series: (rt.series || []).map(function (s) {return {name: s.label, data: s.data, color: COLORS[s.key]};}), stack: true, legend: true, barMaxWidth: 24});
                var inst = K.init('#chartRiskTrend');
                if (inst) { inst.setOption({animation: false, grid: {left: 36, right: 12, top: 44, bottom: 32},
                    legend: {left: 'center', right: 'auto', top: 0, itemWidth: 8, itemGap: 8, textStyle: {fontSize: 11}}, yAxis: {minInterval: 1}}); }
            }
            state.hasTrend = true; id('trendStatus').textContent = '数据更新 ' + (snap.generated_at || '—');
        }).catch(function () {
            if (request !== state.trendRequest) { return; }
            id('trendStatus').textContent = state.hasTrend ? '走势更新失败，保留上次数据' : '走势加载失败';
            id('btnTrendRetry').hidden = false;
            if (!state.hasTrend) { K.empty('#chartRiskTrend', '走势暂不可用'); }
        });
    }
    function feedback(text, failed) {
        id('analysisStatus').hidden = !text; id('analysisStatus').textContent = text;
        id('analysisStatus').classList.toggle('is-error', !!failed);
    }
    function analyze(channel) {
        if (state.analyzing) { return; }
        state.analyzing = true; id('analysisMenu').open = false;
        id('btnReview').disabled = id('btnReviewQQ').disabled = true;
        var started = Date.now(), scope = channel ? 'QQ 频道' : '待处理采集条目';
        function progress() { feedback('正在分析' + scope + ' · ' + Math.floor((Date.now() - started) / 1000) + ' 秒，完成后更新结果。'); }
        progress(); var timer = setInterval(progress, 1000);
        return C.api('POST', '/admin/sentiment', channel ? {action: 'qq'} : {}).then(function (res) {
            if (res.busy) { feedback('已有分析正在运行，请稍后重试。'); }
            else {
                var result = res.result;
                if (!result || typeof result.processed !== 'number' || typeof result.failed !== 'number') { throw new Error('返回数据无效'); }
                feedback(result.processed || result.failed ? '本次处理 ' + result.processed + ' 条，' + result.failed + ' 条待重试。' : '暂无可分析条目。', !!result.failed);
            }
            qqCounts(res.qq_status); loadTrend();
            if (!state.ws || state.ws.readyState !== WebSocket.OPEN) { state.retries = 0; connect(); }
        }).catch(function (err) { feedback('分析请求失败：' + err.message + '。请重试。', true); }).finally(function () {
            clearInterval(timer); state.analyzing = false; id('btnReview').disabled = id('btnReviewQQ').disabled = false;
        });
    }
    function boot() {
        state.rows = readInitial();
        try { state.sound = localStorage.getItem('ck_sentiment_sound') === '1'; } catch (_) {}
        setSound(state.sound, false); render();
        state.rows.forEach(function (r) { if (r.level === 'high') { state.knownHigh.add(String(r.id)); } });
        id('riskStream').addEventListener('toggle', function (event) {
            var detail = event.target;
            if (!detail.matches('.sentiment-detail') || !detail.isConnected) { return; }
            var key = detail.closest('[data-id]').dataset.id;
            if (detail.open) { state.expanded.add(key); } else { state.expanded.delete(key); }
        }, true);
        each('#levelFilter button', function (btn) { btn.addEventListener('click', function () {state.level = btn.dataset.level; render(); id('riskStream').scrollTop = 0;}); });
        id('sourceFilter').addEventListener('change', function () {state.qqOnly = this.value === 'qq'; render(); id('riskStream').scrollTop = 0;});
        id('reviewForm').addEventListener('submit', function (event) {event.preventDefault(); analyze(false);});
        id('btnReviewQQ').addEventListener('click', function () {analyze(true);});
        id('soundToggle').addEventListener('click', function () {setSound(!state.sound, true);});
        id('notifyToggle').addEventListener('click', toggleNotify);
        id('btnReload').addEventListener('click', function () {state.retries = 0; connect(); loadTrend();});
        id('btnTrendRetry').addEventListener('click', loadTrend);
        each('.sentiment-menu', function (menu) {
            menu.addEventListener('toggle', function () {if (menu.open) {each('.sentiment-menu', function (other) {if (other !== menu) {other.open = false;}});}});
        });
        document.addEventListener('click', function (event) {each('.sentiment-menu[open]', function (menu) {if (!menu.contains(event.target)) {menu.open = false;}});});
        document.addEventListener('keydown', function (event) {if (event.key === 'Escape') {each('.sentiment-menu[open]', function (menu) {menu.open = false;menu.querySelector('summary').focus();});}});
        window.addEventListener('beforeunload', function () {state.closing = true;clearTimeout(state.retryTimer);clearTimeout(state.trendTimer);if (state.ws) {state.ws.close();}});
        loadTrend(); connect();
    }
    if (document.readyState === 'loading') {document.addEventListener('DOMContentLoaded', boot);} else {boot();}
})();
