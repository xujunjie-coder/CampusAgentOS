/** Tool overview: read-only registry, local filters and progressively disclosed details. */
(function () {
    'use strict';
    var C = window.Console;
    var state = { tools: [], employees: [], keyword: '', kind: '', binding: '', status: 'loading' };
    function id(name) { return document.getElementById(name); }
    function bound(tool) { return Array.isArray(tool.bound) ? tool.bound : []; }

    function toolRow(tool) {
        var people = bound(tool), toolId = C.esc(tool.id);
        var names = people.length ? '<span class="tool-first-employee" title="' + C.esc(people[0].name) + '">' + C.esc(people[0].name) + '</span>' : '<span class="tool-unbound">未绑定</span>';
        if (people.length > 1) names += '<button type="button" class="tools-text-action" data-tool="' + toolId + '" data-view="employees" aria-label="查看 ' + C.esc(tool.name) + ' 的全部 ' + people.length + ' 位绑定员工">+' + (people.length - 1) + '</button>';
        var description = String(tool.desc || '暂无说明');
        var shortDescription = tool.summary || description.split(/[，；;]/)[0];
        return '<tr><th scope="row" class="tool-name">' + C.esc(tool.name) + '</th>' +
            '<td><span class="tool-purpose" title="' + C.esc(description) + '">' + C.esc(shortDescription) + '</span></td>' +
            '<td class="tool-kind">' + C.esc(tool.kind) + '</td><td><div class="tool-bound">' + names + '</div></td>' +
            '<td><button type="button" class="tools-text-action" data-tool="' + toolId + '" data-view="details" aria-label="查看 ' + C.esc(tool.name) + ' 详情">详情</button></td></tr>';
    }

    function render() {
        if (state.status !== 'loaded') return;
        var keyword = state.keyword.toLocaleLowerCase();
        var rows = state.tools.filter(function (tool) {
            var matches = [tool.name, tool.id, tool.desc, tool.provider].join(' ').toLocaleLowerCase().includes(keyword);
            return matches && (!state.kind || tool.kind === state.kind) &&
                (!state.binding || (state.binding === 'bound' ? bound(tool).length > 0 : !bound(tool).length));
        });
        var filtered = state.keyword || state.kind || state.binding;
        var links = state.tools.reduce(function (total, tool) { return total + bound(tool).length; }, 0);
        id('toolSummary').textContent = (filtered ? '显示 ' + rows.length + ' / ' + state.tools.length + ' 个工具 · 全部共 ' : '共 ' + state.tools.length + ' 个工具 · ') + links + ' 条绑定关系 · ' + state.employees.length + ' 位数字员工';
        id('toolBody').innerHTML = rows.length ? rows.map(toolRow).join('') :
            '<tr><td colspan="5" class="tools-empty">' + (filtered ? '没有匹配的工具<button type="button" class="tools-text-action" data-reset>清空筛选</button>' : '暂无注册工具') + '</td></tr>';
    }

    function apply(data) {
        state.tools = Array.isArray(data.tools) ? data.tools : [];
        state.employees = Array.isArray(data.employees) ? data.employees : [];
        var kinds = Array.from(new Set(state.tools.map(function (tool) { return tool.kind; })));
        id('toolKind').innerHTML = '<option value="">全部类型</option>' + kinds.map(function (kind) {
            return '<option value="' + C.esc(kind) + '">' + C.esc(kind) + '</option>';
        }).join('');
        if (!kinds.includes(state.kind)) state.kind = '';
        id('toolKind').value = state.kind;
        state.status = 'loaded';
        render();
    }

    function load(notify) {
        if (state.status === 'loading' && id('btnReload').disabled) return;
        state.status = 'loading';
        id('btnReload').disabled = true;
        id('toolBody').setAttribute('aria-busy', 'true');
        id('toolSummary').textContent = '正在加载工具…';
        id('toolBody').innerHTML = '<tr><td colspan="5" class="tools-empty">加载中…</td></tr>';
        C.api('GET', '/api/admin/tools').then(function (data) {
            apply(data);
            if (notify) C.toast('已刷新', 'ok');
        }).catch(function (error) {
            state.status = 'error';
            state.tools = [];
            state.employees = [];
            id('toolSummary').textContent = '工具加载失败';
            id('toolBody').innerHTML = '<tr><td colspan="5" class="tools-empty">' + C.esc(error.message || '加载失败') + '<button type="button" class="tools-text-action" data-retry>重试</button></td></tr>';
        }).finally(function () {
            id('btnReload').disabled = false;
            id('toolBody').setAttribute('aria-busy', 'false');
        });
    }

    function openDetails(tool, employeesOnly, trigger) {
        var people = bound(tool);
        var list = people.length ? '<ul>' + people.map(function (person) { return '<li>' + C.esc(person.name) + '</li>'; }).join('') + '</ul>' : '<p>未绑定员工</p>';
        var facts = employeesOnly ? '' : '<dl><dt>工具标识</dt><dd>' + C.esc(tool.id) + '</dd><dt>类型</dt><dd>' + C.esc(tool.kind) + '</dd><dt>提供方</dt><dd>' + C.esc(tool.provider || '未提供') + '</dd><dt>完整说明</dt><dd>' + C.esc(tool.desc || '暂无说明') + '</dd></dl>';
        var content = '<div class="tool-details">' + facts + '<h3>绑定员工 · ' + people.length + '</h3>' + list +
            '<p>这里展示显式配置的绑定关系；修改请前往数字员工。' + (tool.id === 'campus_knowledge' ? '此工具还需绑定知识文档才能使用。' : '') + '</p></div>';
        layui.use('layer', function () {
            layui.layer.open({ type: 1, title: C.esc(tool.name) + (employeesOnly ? ' · 绑定员工' : ' · 详情'),
                skin: 'tool-details-dialog', area: [Math.min(640, innerWidth - 24) + 'px', 'auto'], content: content, shadeClose: true,
                btn: ['关闭'], yes: function (index) { layui.layer.close(index); },
                success: function (layero, index) {
                    var root = layero.nodeType ? layero : layero[0];
                    root.setAttribute('role', 'dialog');
                    root.setAttribute('aria-modal', 'true');
                    root.querySelectorAll('.layui-layer-btn0, .layui-layer-close').forEach(function (button) {
                        button.tabIndex = 0;
                        button.setAttribute('role', 'button');
                        button.setAttribute('aria-label', '关闭');
                        button.addEventListener('keydown', function (event) {
                            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
                        });
                    });
                    root.querySelector('.layui-layer-btn0').focus();
                    root.addEventListener('keydown', function (event) { if (event.key === 'Escape') { layui.layer.close(index); event.preventDefault(); event.stopPropagation(); } });
                }, end: function () { if (trigger.isConnected) trigger.focus(); }
            });
        });
    }

    function boot() {
        id('toolKeyword').addEventListener('input', C.debounce(function () { state.keyword = this.value.trim(); render(); }, 200));
        id('toolKind').addEventListener('change', function () { state.kind = this.value; render(); });
        id('toolBinding').addEventListener('change', function () { state.binding = this.value; render(); });
        id('btnReload').addEventListener('click', function () { state.keyword = id('toolKeyword').value.trim(); load(true); });
        id('toolBody').addEventListener('click', function (event) {
            var button = event.target.closest('button');
            if (!button) return;
            if (button.hasAttribute('data-retry')) { load(false); return; }
            if (button.hasAttribute('data-reset')) {
                state.keyword = state.kind = state.binding = '';
                id('toolKeyword').value = id('toolKind').value = id('toolBinding').value = '';
                render(); id('toolKeyword').focus(); return;
            }
            var tool = state.tools.find(function (item) { return String(item.id) === button.dataset.tool; });
            if (tool) openDetails(tool, button.dataset.view === 'employees', button);
        });
        load(false);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
}());
