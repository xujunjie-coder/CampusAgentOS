/* 会话归档：组合查询、分页与只读详情。 */
(function () {
    'use strict';
    function $(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
    var layer, laypage, requestId = 0, rows = [], currentPage = 1;
    var filters = {}, controller;
    var roleNames = {user:'用户', assistant:'助手', system:'系统'};
    function roleHtml(row) {
        var role = Object.prototype.hasOwnProperty.call(roleNames, row.role) ? row.role : '';
        return '<span class="archive-role ' + role + '">' + esc(roleNames[role] || row.role || '未知') + '</span>' +
            (row.is_partial ? '<span class="archive-badge">中断</span>' : '');
    }
    function timeHtml(value) {
        var parts = String(value || '').split(' ');
        return '<span class="arc-time">' + esc(parts[0] || '—') + '</span>' + (parts.length > 1 ? '<span class="arc-time">' + esc(parts.slice(1).join(' ')) + '</span>' : '');
    }
    function rowHtml(row, index) {
        return '<tr class="archive-row"><td class="arc-id">' + esc(row.id) + '</td><td class="arc-id">' + esc(row.origin_id) + '</td>' +
            '<td><span class="arc-user" title="' + esc(row.username) + '">' + esc(row.username || '—') + '</span></td>' +
            '<td><span class="arc-sid" title="' + esc(row.session_id) + '">' + esc(row.session_id || '—') + '</span></td>' +
            '<td>' + roleHtml(row) + '</td><td><div class="arc-summary">' + esc(row.content || '（无正文）') + '</div></td>' +
            '<td>' + timeHtml(row.origin_created_at) + '</td><td>' + timeHtml(row.archived_at) + '</td>' +
            '<td><button type="button" class="arc-view" data-index="' + index + '" aria-label="查看归档 ' + esc(row.id) + ' 的详情">查看</button></td></tr>';
    }
    function message(text, retry) {
        $('arcBody').innerHTML = '<tr><td colspan="9" class="archive-empty"><p>' + esc(text) + '</p>' +
            (retry ? '<button type="button" class="arc-retry">重新加载</button>' : '') + '</td></tr>';
        $('arcResultStatus').textContent = text;
    }
    function load(page) {
        var version = ++requestId;
        currentPage = page || 1;
        if (controller) controller.abort();
        controller = new AbortController();
        var query = new URLSearchParams(filters);
        query.set('page', currentPage);
        rows = [];
        message('加载中…');
        $('arcTableRegion').setAttribute('aria-busy', 'true');
        $('arcPager').innerHTML = '';
        return fetch('/api/admin/archives?' + query.toString(), {signal:controller.signal}).then(function (resp) {
            if (resp.status === 401) { location.href = '/auth/login'; throw new Error('unauth'); }
            if (!resp.ok) throw new Error('http');
            return resp.json();
        }).then(function (data) {
            if (version !== requestId) return;
            if (!data || data.ok === false) throw new Error('api');
            rows = data.list || [];
            if (rows.length) $('arcBody').innerHTML = rows.map(rowHtml).join('');
            else message(Object.keys(filters).length ? '没有符合条件的归档记录，请调整筛选条件。' : '暂无归档记录，历史消息将在归档任务运行后显示。');
            $('arcResultStatus').textContent = '共 ' + data.total + ' 条归档记录，当前第 ' + currentPage + ' 页';
            laypage.render({elem:'arcPager', count:data.total, limit:data.page_size || 20, curr:currentPage,
                groups:3, theme:'#14b8a6', prev:'上一页', next:'下一页', layout:['count','prev','page','next'],
                jump:function (obj, first) { if (!first) load(obj.curr); }});
            $('arcPager').querySelectorAll('a').forEach(function (link) {
                link.setAttribute('role', 'button');
                link.tabIndex = link.classList.contains('layui-disabled') ? -1 : 0;
                if (link.classList.contains('layui-disabled')) link.setAttribute('aria-disabled', 'true');
                link.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); link.click(); } });
            });
        }).catch(function (error) {
            if (version !== requestId || error.name === 'AbortError') return;
            message('加载失败，请重试。', true);
        }).finally(function () { if (version === requestId) $('arcTableRegion').setAttribute('aria-busy', 'false'); });
    }
    function search() {
        var start = $('arcStart').value, end = $('arcEnd').value;
        var error = $('arcFilterError');
        error.hidden = true;
        $('arcEnd').removeAttribute('aria-invalid');
        if (start && end && start > end) {
            error.textContent = '结束日期不能早于开始日期。'; error.hidden = false;
            $('arcEnd').setAttribute('aria-invalid', 'true'); $('arcEnd').focus(); return;
        }
        filters = {};
        var values = {username:$('arcUsername').value.trim(), session_id:$('arcSessionId').value.trim(), role:$('arcRole').value,
            start_at:start ? start + ' 00:00:00' : '', end_at:end ? end + ' 23:59:59' : '', keyword:$('arcKeyword').value.trim()};
        Object.keys(values).forEach(function (key) { if (values[key]) filters[key] = values[key]; });
        load(1);
    }
    function details(row, trigger) {
        var facts = [['归档 ID',row.id],['原 ID',row.origin_id],['用户名',row.username],['会话 ID',row.session_id],
            ['原消息时间',row.origin_created_at],['归档时间',row.archived_at]];
        var content = '<div class="archive-details"><dl>' + facts.map(function (fact) { return '<dt>' + fact[0] + '</dt><dd>' + esc(fact[1] == null ? '—' : fact[1]) + '</dd>'; }).join('') +
            '<dt>角色与状态</dt><dd>' + roleHtml(row) + '</dd></dl><h3>完整消息</h3><pre>' + esc(row.content || '（无正文）') + '</pre></div>';
        layer.open({type:1, title:'归档详情', skin:'archive-details-dialog', area:[Math.min(760, innerWidth - 24) + 'px','auto'],
            content:content, shadeClose:true, btn:['关闭'], yes:function (index) { layer.close(index); },
            success:function (layero, index) {
                var root = layero.nodeType ? layero : layero[0];
                root.setAttribute('role','dialog'); root.setAttribute('aria-modal','true'); root.setAttribute('aria-label','归档详情');
                root.querySelectorAll('.layui-layer-btn0, .layui-layer-close').forEach(function (button) {
                    button.tabIndex = 0; button.setAttribute('role','button'); button.setAttribute('aria-label','关闭');
                    button.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); button.click(); } });
                });
                root.querySelector('.layui-layer-btn0').focus();
                root.addEventListener('keydown', function (e) {
                    if (e.key === 'Escape') { layer.close(index); e.preventDefault(); e.stopPropagation(); }
                    if (e.key === 'Tab') {
                        var stops = Array.from(root.querySelectorAll('[tabindex="0"]'));
                        var first = stops[0], last = stops[stops.length - 1];
                        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
                    }
                });
            }, end:function () { if (trigger.isConnected) trigger.focus(); }});
    }
    function init() {
        layui.use(['layer','laypage'], function () {
            layer = layui.layer; laypage = layui.laypage;
            $('arcFilters').addEventListener('submit', function (e) { e.preventDefault(); search(); });
            $('arcRole').addEventListener('change', search);
            $('arcReset').addEventListener('click', function () {
                $('arcFilters').reset(); $('arcFilterError').hidden = true; $('arcEnd').removeAttribute('aria-invalid'); filters = {}; load(1);
            });
            $('arcBody').addEventListener('click', function (e) {
                var button = e.target.closest('button');
                if (!button) return;
                if (button.classList.contains('arc-retry')) { load(currentPage); return; }
                var row = rows[Number(button.dataset.index)];
                if (row) details(row, button);
            });
            load(1);
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
