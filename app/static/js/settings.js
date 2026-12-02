/** System settings: independent drafts, immediate icon uploads and guarded database actions. */
(function () {
    'use strict';
    var C = window.Console;
    var root = document.querySelector('.settings-page');
    var active = 'brand';
    var baseline = {};
    var busy = {};
    var navigating = false;
    var fields = {
        brand: {site_name: 'siteName', site_subtitle: 'siteSubtitle', ui_watermark: 'uiWatermark', dashboard_refresh: 'dashboardRefresh'},
        voice: {tts_voice: 'ttsVoice', tts_rate: 'ttsRate', tts_autoplay: 'ttsAutoplay', asr_enabled: 'asrEnabled', face_engine: 'faceEngine', face_threshold: 'faceThreshold'},
        security: {session_ttl_hours: 'sessionTtl', login_max_fails: 'loginFails', login_lock_minutes: 'lockMinutes', audit_keep_days: 'auditDays'}
    };
    function id(name) { return document.getElementById(name); }
    function val(name) { return id(name).value.trim(); }
    function driver() { return root.querySelector('input[name="dbDriver"]:checked').value; }
    function read(group) {
        var result = {};
        if (group === 'db') {
            result.driver = driver();
            if (result.driver === 'mysql') {
                ['dbHost', 'dbPort', 'dbUser', 'dbPassword', 'dbName', 'dbCharset'].forEach(function (name) { result[name] = val(name); });
            }
        } else {
            Object.keys(fields[group]).forEach(function (key) {
                var el = id(fields[group][key]);
                result[key] = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value.trim();
            });
        }
        return result;
    }
    function dirty(group) { return JSON.stringify(read(group)) !== baseline[group]; }
    function anyDirty() { return Object.keys(baseline).some(dirty); }
    function status() {
        Object.keys(baseline).forEach(function (group) { id('tab-' + group).querySelector('.settings-dirty').hidden = !dirty(group); });
        id('settingsStatus').textContent = dirty(active) ? '当前类别有未保存的修改' : '';
    }
    function feedback(group, text, error) {
        var box = id('feedback-' + group);
        box.textContent = text;
        box.classList.toggle('is-error', !!error);
    }
    function lock(group, value) {
        busy[group] = value;
        id('panel-' + group).setAttribute('aria-busy', String(value));
        id('form-' + group).querySelectorAll('input, select, button').forEach(function (el) {
            if (value) { el.dataset.wasDisabled = el.disabled ? '1' : '0'; el.disabled = true; }
            else { el.disabled = el.dataset.wasDisabled === '1'; delete el.dataset.wasDisabled; }
        });
    }
    function post(body) { return C.api('POST', '/api/admin/settings', body); }
    function selectTab(group, focus) {
        active = group;
        root.querySelectorAll('[role="tab"]').forEach(function (tab) {
            var selected = tab.dataset.tab === group;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            id(tab.getAttribute('aria-controls')).hidden = !selected;
            if (selected && focus) { tab.focus(); tab.scrollIntoView({block: 'nearest', inline: 'nearest'}); }
        });
        status();
    }
    function icon(target, url) {
        var box = id(target);
        box.replaceChildren();
        var el;
        if (url && url.indexOf('/static/uploads/brand/') === 0) {
            el = document.createElement('img'); el.src = url; el.alt = '';
        } else { el = document.createElement('i'); el.className = 'fas fa-university'; el.setAttribute('aria-hidden', 'true'); }
        box.appendChild(el);
    }
    function preview() {
        id('brandPreviewName').textContent = val('siteName') || '系统名称';
        id('brandTabName').textContent = val('siteName') || '系统名称';
        id('brandPreviewSubtitle').textContent = val('siteSubtitle');
        icon('brandTabIcon', val('siteFavicon'));
        icon('brandLargeIcon', val('siteLogo'));
    }
    function validate(group) {
        var controls = id('form-' + group).querySelectorAll('input:not([type="hidden"]), select');
        for (var i = 0; i < controls.length; i += 1) {
            var el = controls[i];
            if (group === 'db' && driver() !== 'mysql' && el.closest('#mysqlFields')) { continue; }
            if (el.type === 'number' && el.value === '') { el.setCustomValidity('请填写数值'); }
            else { el.setCustomValidity(''); }
            if (!el.reportValidity()) { return false; }
        }
        if (group === 'brand' && !val('siteName')) {
            feedback(group, '系统名称不能为空', true); id('siteName').focus(); return false;
        }
        return true;
    }
    function save(group) {
        if (busy[group] || !validate(group)) { return; }
        var values = read(group);
        lock(group, true); feedback(group, '正在保存…');
        post({action: 'save', group: group, values: values}).then(function (res) {
            // Reflect canonical values only for the submitted group, keeping other drafts intact.
            Object.keys(fields[group]).forEach(function (key) {
                var canonical = res.saved && res.saved[key];
                if (canonical === undefined) { return; }
                var el = id(fields[group][key]);
                if (el.type === 'checkbox') { el.checked = String(canonical) === '1'; }
                else { el.value = canonical; }
            });
            baseline[group] = JSON.stringify(read(group));
            feedback(group, group === 'security' ? '安全参数已保存，新登录按新策略执行。' : (group === 'brand' ? '标识设置已保存，新打开页面生效。' : '语音与人脸配置已保存。'));
            if (group === 'brand') {
                var name = val('siteName');
                document.title = name + ' | 系统设置';
                var brand = document.querySelector('.admin-logo-name'); if (brand) { brand.textContent = name; }
                preview();
            }
        }).catch(function (err) { feedback(group, err.message || '保存失败，请重试', true); })
            .finally(function () { lock(group, false); status(); });
    }
    function upload(kind, inputName, hiddenName, previewName) {
        var input = id(inputName), file = input.files && input.files[0];
        if (!file || busy.brand) { input.value = ''; return; }
        if (file.size > 64 * 1024) { feedback('brand', '图片超过 64 KB，请压缩后再上传', true); input.value = ''; return; }
        lock('brand', true); feedback('brand', '正在上传图标…');
        new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function () { resolve(reader.result); };
            reader.onerror = reader.onabort = function () { reject(new Error('读取图片失败，请重新选择')); };
            reader.readAsDataURL(file);
        }).then(function (data) { return post({action: 'brand', kind: kind, data_uri: data}); })
            .then(function (res) {
                if (!res.url || res.url.indexOf('/static/uploads/brand/') !== 0) { throw new Error('图标响应异常，请刷新确认'); }
                id(hiddenName).value = res.url;
                icon(previewName, res.url); preview();
                if (kind === 'favicon') {
                    var link = document.querySelector('link[rel="icon"]');
                    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
                    link.href = res.url;
                }
                feedback('brand', '图标已上传并立即保存，其他未保存修改仍需点击保存。');
            }).catch(function (err) { feedback('brand', err.message || '上传失败', true); })
            .finally(function () { input.value = ''; lock('brand', false); status(); });
    }
    function syncDriver() {
        var mysql = driver() === 'mysql';
        id('mysqlFields').classList.toggle('is-on', mysql);
        id('mysqlFields').querySelectorAll('input').forEach(function (el) { el.disabled = !mysql; });
    }
    function dbParams() {
        if (driver() !== 'mysql') { return {}; }
        var params = {host: val('dbHost'), port: val('dbPort'), user: val('dbUser'), name: val('dbName'), charset: val('dbCharset')};
        var pw = val('dbPassword');
        if (pw && pw.indexOf('****') !== 0) { params.password = pw; }
        return params;
    }
    function testDb() {
        if (busy.db || !validate('db')) { return; }
        lock('db', true); feedback('db', '正在测试所选连接…');
        post({action: 'db_test', driver: driver(), params: dbParams()}).then(function (res) {
            feedback('db', '所选连接测试通过：' + (res.version || '') + ' · ' + (res.detail || ''));
        }).catch(function (err) { feedback('db', err.message || '测试失败', true); })
            .finally(function () { lock('db', false); });
    }
    function switchDb() {
        if (busy.db || !validate('db')) { return; }
        var tip = '历史数据不会自动迁移，切换后需要重新登录。';
        if (['brand', 'voice', 'security'].some(dirty)) { tip += '其他类别尚有未保存修改，继续将丢失这些修改。'; }
        var selected = driver(), params = dbParams();
        // Lock while confirming, so repeated clicks cannot create multiple switch dialogs.
        lock('db', true);
        var confirmed = false;
        function execute() {
            confirmed = true; feedback('db', '正在保存并切换数据库…');
            post({action: 'db_switch', driver: selected, params: params}).then(function () {
                navigating = true;
                feedback('db', '切换成功，正在返回登录页…');
                location.href = '/auth/login?next=/admin/settings';
            }).catch(function (err) { feedback('db', err.message || '切换失败', true); })
                .finally(function () { lock('db', false); });
        }
        if (window.layui && layui.layer) {
            var index = layui.layer.confirm(tip, {title: '确认切换到 ' + (selected === 'mysql' ? 'MySQL' : 'SQLite'), icon: 3,
                end: function () { if (!confirmed) { lock('db', false); id('btnSwitchDb').focus(); } }}, function () { execute(); layui.layer.close(index); });
            var dialog = document.getElementById('layui-layer' + index);
            if (dialog) {
                dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', '确认切换数据库');
                dialog.querySelectorAll('a').forEach(function (el) { el.tabIndex = 0; el.setAttribute('role', 'button');
                    el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } }); });
                var first = dialog.querySelector('.layui-layer-btn0'); if (first) { first.focus(); }
                dialog.addEventListener('keydown', function (e) {
                    if (e.key === 'Escape') { layui.layer.close(index); }
                    if (e.key === 'Tab') {
                        var stops = Array.prototype.slice.call(dialog.querySelectorAll('a[tabindex="0"]'));
                        var at = stops.indexOf(document.activeElement);
                        if (stops.length) { e.preventDefault(); stops[(at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus(); }
                    }
                });
            }
        } else if (window.confirm(tip)) { execute(); } else { lock('db', false); }
    }
    function fillVoices() {
        var select = id('ttsVoice');
        if (!window.speechSynthesis) { select.disabled = true; select.title = '当前浏览器不支持语音播报，保留已保存配置'; return; }
        if (busy.voice) { return; }
        var current = select.value;
        var voices = window.speechSynthesis.getVoices() || [];
        select.replaceChildren(new Option('自动（优先中文语音）', ''));
        voices.forEach(function (v) { if ((v.lang || '').toLowerCase().indexOf('zh') === 0) { select.add(new Option(v.name + '（' + v.lang + '）', v.name)); } });
        if (current && !Array.prototype.some.call(select.options, function (opt) { return opt.value === current; })) {
            select.add(new Option(current + '（当前已选）', current));
        }
        select.value = current;
    }
    function boot() {
        Object.keys(fields).forEach(function (group) {
            id('form-' + group).addEventListener('submit', function (e) { e.preventDefault(); save(group); });
        });
        id('form-db').addEventListener('submit', function (e) { e.preventDefault(); testDb(); });
        root.querySelectorAll('[role="tab"]').forEach(function (tab, i, tabs) {
            tab.addEventListener('click', function () { selectTab(tab.dataset.tab); });
            tab.addEventListener('keydown', function (e) {
                var next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
                if (next >= 0) { e.preventDefault(); selectTab(tabs[next].dataset.tab, true); }
            });
        });
        root.addEventListener('input', function (e) {
            if (e.target.setCustomValidity) { e.target.setCustomValidity(''); }
            if (e.target.closest('#form-db')) { feedback('db', '连接参数已变更，请重新测试。'); }
            status();
            if (active === 'brand') { preview(); }
        });
        root.addEventListener('change', function (e) {
            if (e.target.name === 'dbDriver') { syncDriver(); feedback('db', '连接参数已变更，请测试所选连接。'); }
            else if (e.target.closest('#form-db')) { feedback('db', '连接参数已变更，请重新测试。'); }
            status();
        });
        ['logo', 'favicon'].forEach(function (kind) {
            var isLogo = kind === 'logo', pick = isLogo ? 'btnPickLogo' : 'btnPickFavicon', input = kind + 'File';
            id(pick).addEventListener('click', function () { id(input).click(); });
            id(input).addEventListener('change', function () { upload(kind, input, isLogo ? 'siteLogo' : 'siteFavicon', kind + 'Preview'); });
        });
        id('btnTestDb').addEventListener('click', testDb);
        id('btnSwitchDb').addEventListener('click', switchDb);
        syncDriver(); fillVoices(); preview();
        Object.keys(fields).concat(['db']).forEach(function (group) { baseline[group] = JSON.stringify(read(group)); });
        status();
        if (window.speechSynthesis) { window.speechSynthesis.addEventListener('voiceschanged', fillVoices); }
        window.addEventListener('beforeunload', function (e) {
            if (!navigating && (anyDirty() || Object.keys(busy).some(function (group) { return busy[group]; }))) { e.preventDefault(); e.returnValue = ''; }
        });
    }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', boot); } else { boot(); }
})();
