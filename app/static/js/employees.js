/*
 * employees.js —— 数字员工管理前端逻辑（表现层，任务9）
 * 由 templates/admin/employees.html 引入（admin.js 只负责后台壳），负责：
 *   1. 员工列表：响应式精简卡片、12 条/页，
 *      卡片保留身份/职责/状态/配置概况，低频操作放入更多菜单
 *   2. 新增/编辑弹层（layui form）：instructions Markdown 可视化编辑器
 *      （工具栏插入 + 编辑/分栏/预览三态，纯手写渲染器零第三方库）、
 *      多 md 文件关联（workspace 文件浏览下钻选取）、工具链路动态复选、
 *      RAG 知识文档绑定、工作空间目录配置、头像图标选择
 *   3. 启停开关 / 删除确认 / 设为默认（默认员工 = 前台对话使用）
 *   4. 所有请求带 X-Xsrftoken（取自后台退出登录隐藏表单），与后端 xsrf_cookies=True 对齐，
 *      DELETE 同样必须携带 token（admin.css/base 约定）
 */
(function () {
    "use strict";

    var PAGE_SIZE = 12;
    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
        });
    }
    // layer 回调的 layero 可能是 jQuery 对象，归一为真实 DOM
    function toDom(layero) {
        if (!layero) return layero;
        if (layero.nodeType === 1) return layero;
        return layero.length != null ? layero[0] : layero;
    }
    function xsrf() {
        var f = $("adminLogoutForm");
        if (!f) return "";
        var i = f.querySelector('input[name="_xsrf"]');
        return i ? i.value : "";
    }

    var L = {}; // layer/form/laypage

    function api(method, url, body) {
        var opt = {
            method: method,
            headers: { "Content-Type": "application/json", "X-Xsrftoken": xsrf() }
        };
        if (body !== undefined) opt.body = JSON.stringify(body);
        return fetch(url, opt).then(function (resp) {
            if (resp.status === 401) { location.href = "/auth/login"; return Promise.reject("unauth"); }
            return resp.json();
        }).then(function (data) {
            if (data && data.ok === false) {
                L.layer.msg(data.error || "操作失败", { icon: 2 });
                return Promise.reject(data);
            }
            return data;
        }).catch(function (e) {
            if (e && e !== "unauth" && !e.error) L.layer.msg("网络异常：" + e, { icon: 2 });
            return Promise.reject(e);
        });
    }

    /* ============================================================
     * Markdown 渲染器（编辑器预览用，纯手写零依赖）
     * 支持：围栏代码块/ATX标题/列表/引用/分隔线/表格/段落 + 行内
     *       粗体/斜体/删除线/行内代码/链接；全部先转义再拼装防 XSS
     * ============================================================ */
    function inlineMd(s) {
        s = s.replace(/`([^`]+)`/g, function (m, c) { return "<code>" + c + "</code>"; });
        s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
        s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
        s = s.replace(/\*([^*<]+)\*/g, "<i>$1</i>");
        s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
            '<a href="$2" target="_blank" rel="noopener">$1</a>');
        return s;
    }
    function renderMarkdown(md) {
        var text = esc(md || "");
        var blocks = [];
        // 围栏代码块先行抽出，内部内容不再参与后续解析
        text = text.replace(/```([\s\S]*?)```/g, function (m, code) {
            blocks.push("<pre><code>" + code.replace(/^\n/, "").replace(/\n$/, "") + "</code></pre>");
            return "\u0001" + (blocks.length - 1) + "\u0001";
        });
        var lines = text.split("\n"), out = [], i = 0;
        function inline(line) { return inlineMd(line); }
        while (i < lines.length) {
            var line = lines[i];
            if (/^\u0001\d+\u0001$/.test(line.trim())) {
                out.push(blocks[parseInt(line.trim().slice(1, -1), 10)]);
                i++; continue;
            }
            var h = line.match(/^(#{1,4})\s+(.*)$/);
            if (h) { out.push("<h" + h[1].length + ">" + inline(h[2]) + "</h" + h[1].length + ">"); i++; continue; }
            if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
            if (/^&gt;\s?/.test(line)) {
                var bq = [];
                while (i < lines.length && /^&gt;\s?/.test(lines[i])) { bq.push(inline(lines[i].replace(/^&gt;\s?/, ""))); i++; }
                out.push("<blockquote>" + bq.join("<br>") + "</blockquote>"); continue;
            }
            if (/^\s*[-*]\s+/.test(line)) {
                var ul = [];
                while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { ul.push("<li>" + inline(lines[i].replace(/^\s*[-*]\s+/, "")) + "</li>"); i++; }
                out.push("<ul>" + ul.join("") + "</ul>"); continue;
            }
            if (/^\s*\d+\.\s+/.test(line)) {
                var ol = [];
                while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { ol.push("<li>" + inline(lines[i].replace(/^\s*\d+\.\s+/, "")) + "</li>"); i++; }
                out.push("<ol>" + ol.join("") + "</ol>"); continue;
            }
            if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
                var cells = function (l) {
                    return l.trim().replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); });
                };
                var thead = cells(line), tbl = ["<table><thead><tr>" + thead.map(function (c) { return "<th>" + inline(c) + "</th>"; }).join("") + "</tr></thead><tbody>"];
                i += 2;
                while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
                    tbl.push("<tr>" + cells(lines[i]).map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>");
                    i++;
                }
                tbl.push("</tbody></table>");
                out.push(tbl.join("")); continue;
            }
            if (!line.trim()) { i++; continue; }
            var para = [];
            while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*[-*]\s|\s*\d+\.\s|&gt;|\||\u0001)/.test(lines[i].trim()) && !/^\s*(---+|\*\*\*+)\s*$/.test(lines[i])) {
                para.push(inline(lines[i])); i++;
            }
            out.push("<p>" + para.join("<br>") + "</p>");
        }
        return out.join("");
    }

    /* ============================================================
     * Markdown 编辑器（工具栏对 textarea 选区做包裹/行前缀插入）
     * ============================================================ */
    var MdEditor = {
        html: function (id, value) {
            var btn = function (act, icon, title) {
                return '<button type="button" data-md="' + act + '" title="' + title + '"><i class="' + icon + '"></i></button>';
            };
            return '<div class="emp-md-editor" id="' + id + '-wrap">' +
                '<div class="emp-md-bar">' +
                btn("h2", "fas fa-heading", "标题") + btn("bold", "fas fa-bold", "加粗") +
                btn("italic", "fas fa-italic", "斜体") + btn("ul", "fas fa-list-ul", "无序列表") + btn("link", "fas fa-link", "链接") +
                '<details class="emp-md-more"><summary aria-label="更多 Markdown 格式">···</summary><div>' + btn("strike", "fas fa-strikethrough", "删除线") +
                btn("code", "fas fa-code", "行内代码") +
                btn("ol", "fas fa-list-ol", "有序列表") +
                btn("quote", "fas fa-quote-left", "引用") + btn("table", "fas fa-table", "表格") +
                btn("block", "fas fa-clone", "代码块") + '</div></details>' +
                '<span class="spacer"></span>' +
                '<button type="button" data-md="mode-edit" class="mode-on">编辑</button>' +
                '<button type="button" data-md="mode-split">分栏</button>' +
                '<button type="button" data-md="mode-preview">预览</button>' +
                "</div>" +
                '<div class="emp-md-area">' +
                '<textarea aria-label="系统提示词" id="' + id + '-text" placeholder="输入 Markdown 格式的系统提示词（人设 / 行为规范 / 自我认知）">' + esc(value) + "</textarea>" +
                '<div class="emp-md-preview" id="' + id + '-prev"></div>' +
                "</div></div>";
        },
        bind: function (id) {
            var wrap = $(id + "-wrap"), ta = $(id + "-text"), prev = $(id + "-prev");
            function sync() { prev.innerHTML = renderMarkdown(ta.value) || '<p style="color:#a5aebb;">（预览为空）</p>'; }
            function setMode(m) {
                wrap.classList.remove("split", "preview-only");
                if (m !== "edit") wrap.classList.add(m === "split" ? "split" : "preview-only");
                wrap.querySelectorAll("[data-md^=mode]").forEach(function (b) {
                    b.classList.toggle("mode-on", b.getAttribute("data-md") === "mode-" + m);
                });
                sync();
            }
            function surround(l, r, ph) {
                var s = ta.selectionStart, e = ta.selectionEnd;
                var sel = ta.value.slice(s, e) || ph;
                ta.value = ta.value.slice(0, s) + l + sel + r + ta.value.slice(e);
                ta.focus();
                ta.setSelectionRange(s + l.length, s + l.length + sel.length);
                sync();
            }
            function linePrefix(prefix) {
                var s = ta.selectionStart;
                var ls = ta.value.lastIndexOf("\n", s - 1) + 1;
                ta.value = ta.value.slice(0, ls) + prefix + ta.value.slice(ls);
                ta.focus();
                ta.setSelectionRange(s + prefix.length, s + prefix.length);
                sync();
            }
            function insert(text) {
                var s = ta.selectionStart;
                ta.value = ta.value.slice(0, s) + text + ta.value.slice(ta.selectionEnd);
                ta.focus();
                ta.setSelectionRange(s + text.length, s + text.length);
                sync();
            }
            wrap.querySelector(".emp-md-bar").addEventListener("click", function (e) {
                var b = e.target.closest("[data-md]");
                if (!b) return;
                var act = b.getAttribute("data-md");
                var more = wrap.querySelector('.emp-md-more');
                if (more) more.open = false;
                if (act === "mode-edit") return setMode("edit");
                if (act === "mode-split") return setMode("split");
                if (act === "mode-preview") return setMode("preview");
                if (act === "h2") return linePrefix("## ");
                if (act === "bold") return surround("**", "**", "加粗文本");
                if (act === "italic") return surround("*", "*", "斜体文本");
                if (act === "strike") return surround("~~", "~~", "删除文本");
                if (act === "code") return surround("`", "`", "code");
                if (act === "link") return surround("[", "](https://)", "链接文字");
                if (act === "ul") return linePrefix("- ");
                if (act === "ol") return linePrefix("1. ");
                if (act === "quote") return linePrefix("> ");
                if (act === "table") return insert("\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n");
                if (act === "block") return insert("\n```\n代码块\n```\n");
            });
            ta.addEventListener("input", sync);
            return { getText: function () { return ta.value; }, setMode: setMode };
        }
    };

    /* ============================================================
     * workspace 文件浏览弹层（关联 md 文件到 instructions）
     * ============================================================ */
    var Browse = {
        open: function (rootDom, onPick, startPath) {
            var path = startPath || "";
            var idx = L.layer.open({
                type: 1,
                title: '<i class="fas fa-folder-open"></i> 浏览 workspace 目录（选择要关联的 .md 文件）',
                area: ["680px", "520px"],
                shadeClose: true,
                content: '<div class="emp-browse">' +
                    '<div class="emp-browse-path"><i class="fas fa-map-marker-alt"></i> workspace / <code id="empBrowsePath">（根目录）</code>' +
                    '<button type="button" class="layui-btn layui-btn-primary layui-btn-sm" id="empBrowseUp" style="margin-left:auto;"><i class="fas fa-level-up-alt"></i> 上级</button></div>' +
                    '<div class="emp-browse-main" id="empBrowseMain"><div class="emp-browse-empty"><i class="fas fa-spinner fa-spin"></i> 加载中…</div></div></div>',
                success: function (layero) {
                    var dom = toDom(layero);
                    var main = dom.querySelector("#empBrowseMain");
                    var pathEl = dom.querySelector("#empBrowsePath");
                    function load(p) {
                        path = p || "";
                        pathEl.textContent = path ? path + "/" : "（根目录）";
                        api("GET", "/api/admin/employees/files?path=" + encodeURIComponent(path)).then(function (d) {
                            var html = "";
                            if (path) {
                                html += '<div class="emp-browse-item dir" data-dir="' + esc(path.split("/").slice(0, -1).join("/")) + '">' +
                                    '<i class="fas fa-level-up-alt"></i> ..（上级）</div>';
                            }
                            (d.dirs || []).forEach(function (dir) {
                                html += '<div class="emp-browse-item dir" data-dir="' + esc(dir) + '">' +
                                    '<i class="fas fa-folder"></i> ' + esc(dir.split("/").pop()) + "</div>";
                            });
                            (d.mds || []).forEach(function (f) {
                                html += '<div class="emp-browse-item md"><i class="fab fa-markdown"></i> ' +
                                    esc(f.path) + '<span class="size">' + (f.size > 1024 ? (f.size / 1024).toFixed(1) + " KB" : f.size + " B") + "</span>" +
                                    '<button type="button" class="layui-btn layui-btn-sm" data-link="' + esc(f.path) + '"><i class="fas fa-link"></i> 关联</button></div>';
                            });
                            main.innerHTML = html || '<div class="emp-browse-empty"><i class="fas fa-inbox"></i> 该目录暂无子目录 / md 文件</div>';
                        }).catch(function () {
                            main.innerHTML = '<div class="emp-browse-empty"><i class="fas fa-exclamation-triangle"></i> 目录读取失败</div>';
                        });
                    }
                    main.addEventListener("click", function (e) {
                        var dir = e.target.closest("[data-dir]");
                        if (dir) return load(dir.getAttribute("data-dir"));
                        var link = e.target.closest("[data-link]");
                        if (link) {
                            onPick(link.getAttribute("data-link"));
                            L.layer.msg("已加入关联清单，保存后生效", { icon: 1 });
                        }
                    });
                    dom.querySelector("#empBrowseUp").addEventListener("click", function () {
                        if (!path) return;
                        var parts = path.split("/");
                        parts.pop();
                        load(parts.join("/"));
                    });
                    load("");
                }
            });
            return idx;
        }
    };

    /* ============================================================
     * 橱窗列表模块
     * ============================================================ */
    var EmployeeModule = {
        page: 1, keyword: "", status: "", rowCache: {}, loadRequest: 0,

        init: function () {
            var self = this;
            $("empSearch").addEventListener("click", function () {
                self.keyword = $("empKeyword").value.trim();
                self.load(1);
            });
            $("empReset").addEventListener("click", function () {
                $("empKeyword").value = "";
                self.keyword = "";
                self.status = "";
                $("empStatus").value = "";
                L.form.render("select");
                self.load(1);
            });
            $("empKeyword").addEventListener("keydown", function (e) {
                if (e.key === "Enter") $("empSearch").click();
            });
            $("empAdd").addEventListener("click", function () { self.openForm(null); });
            L.form.on("select(empStatus)", function (data) {
                self.status = data.value;
                self.load(1);
            });
            // 卡片快捷操作：事件委托
            $("empGrid").addEventListener("click", function (e) {
                var btn = e.target.closest("[data-act]");
                if (!btn) return;
                if (btn.dataset.act === 'reset-search') { $('empReset').click(); return; }
                if (btn.dataset.act === 'add') { self.openForm(null); return; }
                if (btn.dataset.act === 'retry') { self.load(self.page); return; }
                var menu = btn.closest('.emp-more');
                if (menu) { menu.open = false; menu.querySelector('summary').focus(); }
                var id = parseInt(btn.getAttribute("data-id"), 10);
                var row = self.rowCache[id];
                if (!row) return;
                var act = btn.getAttribute("data-act");
                if (act === "edit") self.openDetail(row);
                else if (act === "default") self.setDefault(row);
                else if (act === "del") self.del(row);
            });
            var grid = $('empGrid');
            grid.addEventListener('toggle', function (event) {
                if (!event.target.matches('.emp-more') || !event.target.open) return;
                var menu = event.target, panel = menu.querySelector('.emp-more-menu');
                var content = grid.closest('.layui-body');
                var bottom = content ? Math.min(innerHeight, content.getBoundingClientRect().bottom) : innerHeight;
                menu.classList.toggle('opens-up', menu.querySelector('summary').getBoundingClientRect().bottom + panel.offsetHeight + 4 > bottom);
                grid.querySelectorAll('.emp-more[open]').forEach(function (menu) { if (menu !== event.target) menu.open = false; });
            }, true);
            grid.addEventListener('keydown', function (event) {
                if (event.key === 'Escape') {
                    var menu = event.target.closest('.emp-more[open]');
                    if (menu) { menu.open = false; menu.querySelector('summary').focus(); event.preventDefault(); }
                }
            });
            document.addEventListener('pointerdown', function (event) {
                grid.querySelectorAll('.emp-more[open]').forEach(function (menu) { if (!menu.contains(event.target)) menu.open = false; });
            });
            grid.addEventListener('focusout', function (event) {
                var menu = event.target.closest('.emp-more');
                if (menu && !menu.contains(event.relatedTarget)) menu.open = false;
            });
            this.load(1);
        },

        load: function (page) {
            var self = this;
            this.page = page || 1;
            var request = ++this.loadRequest;
            $('empGrid').setAttribute('aria-busy', 'true');
            var url = "/api/admin/employees?page=" + this.page +
                "&keyword=" + encodeURIComponent(this.keyword) +
                "&status=" + encodeURIComponent(this.status);
            return api("GET", url).then(function (d) {
                if (request !== self.loadRequest) return;
                // Removing the last row on a later page should return to the last valid page.
                var lastPage = Math.max(1, Math.ceil(d.total / PAGE_SIZE));
                if (self.page > lastPage) return self.load(lastPage);
                $("empCount").textContent = d.total;
                $('empPager').parentElement.hidden = !d.total;
                self.rowCache = {};
                var html = "";
                (d.list || []).forEach(function (m) {
                    self.rowCache[m.id] = m;
                    html += self.cardHtml(m);
                });
                $("empGrid").innerHTML = html || (self.keyword || self.status
                    ? '<div class="emp-grid-empty">没有匹配的数字员工<button type="button" data-act="reset-search">清空筛选</button></div>'
                    : '<div class="emp-grid-empty">暂无数字员工<button type="button" data-act="add">新增数字员工</button></div>');
                L.laypage.render({
                    elem: "empPager",
                    count: d.total,
                    limit: PAGE_SIZE,
                    curr: self.page,
                    layout: d.total > PAGE_SIZE ? ["prev", "page", "next", "skip"] : ["prev", "page", "next"],
                    jump: function (obj, first) { if (!first) self.load(obj.curr); }
                });
                // 卡片启停开关：每张卡片是一个独立 .layui-form 容器（lay-filter=empCard<id>），
                // 按容器 filter 分别渲染，否则 layui 不出开关皮肤（同 models.js 思维开关的坑）
                $("empGrid").querySelectorAll(".emp-card.layui-form").forEach(function (box) {
                    L.form.render("checkbox", box.getAttribute("lay-filter"));
                });
            }).catch(function () {
                if (request !== self.loadRequest) return;
                $('empCount').textContent = '—';
                $('empPager').parentElement.hidden = true;
                $("empGrid").innerHTML = '<div class="emp-grid-empty">数字员工加载失败<button type="button" data-act="retry">重试</button></div>';
            }).finally(function () {
                if (request === self.loadRequest) $('empGrid').setAttribute('aria-busy', 'false');
            });
        },

        cardHtml: function (m) {
            var meta = [];
            if ((m.tools || []).length) meta.push(m.tools.length + ' 个工具');
            meta.push((m.rag_kb_ids || []).length ? '已绑定知识库' : '未绑定知识库');
            var defaultAction = m.is_default ? '' : '<button type="button" data-act="default" data-id="' + m.id + '">设为默认</button>';
            return '<article class="emp-card layui-form' + (m.enabled ? '' : ' is-disabled') + '" data-id="' + m.id + '" lay-filter="empCard' + m.id + '">' +
                '<div class="emp-card-head"><div class="emp-avatar" aria-hidden="true"><i class="' + esc(m.avatar || 'fas fa-briefcase') + '"></i></div>' +
                '<div class="emp-title-wrap"><h3 class="emp-name" title="' + esc(m.name) + '">' + esc(m.name) + '</h3>' +
                (m.is_default ? '<span class="emp-default-label"><i class="fas fa-star" aria-hidden="true"></i> 默认</span>' : '') + '</div>' +
                '<div class="emp-switch"><input type="checkbox" name="empToggle" aria-label="启用 ' + esc(m.name) + '" lay-skin="switch" lay-text="启用|停用" lay-filter="empToggle" data-id="' + m.id + '"' + (m.enabled ? ' checked' : '') + '></div></div>' +
                '<p class="emp-desc" title="' + esc(m.description || '') + '">' + (esc(m.description) || '暂无简介') + '</p>' +
                '<p class="emp-card-summary">' + meta.join(' · ') + '</p>' +
                '<div class="emp-actions"><button type="button" class="emp-config-link" data-act="edit" data-id="' + m.id + '" aria-label="配置 ' + esc(m.name) + '">配置</button>' +
                '<details class="emp-more"><summary aria-label="更多操作：' + esc(m.name) + '" title="更多操作">···</summary><div class="emp-more-menu">' + defaultAction +
                '<button type="button" class="emp-delete-action" data-act="del" data-id="' + m.id + '">删除</button></div></details></div></article>';
        },

        /* ---------- 编辑走详情接口取完整 instructions 正文 ---------- */
        openDetail: function (row) {
            var self = this;
            api("GET", "/api/admin/employees/" + row.id).then(function (d) {
                self.openForm(d.row, d.instructions);
            });
        },

        /* ---------- 新增 / 编辑弹层 ---------- */
        openForm: function (row, instructionsFull) {
            var self = this;
            var isEdit = !!row;
            row = row || {};
            var instructions = instructionsFull != null ? instructionsFull : (row.instructions || "");
            var linkFiles = (row.link_files || []).slice();
            var tools = (row.tools || []).slice();
            var avatar = row.avatar || "fas fa-briefcase";
            // 弹层内部状态须声明在 openForm 作用域：success 里赋值、yes 里读取，
            // 若 var 在 success 回调内会跨闭包引用不到（ReferenceError 导致保存中断）
            var editor = null;
            var currentIcon = avatar;
            var ICONS = ["fas fa-briefcase", "fas fa-robot", "fas fa-user-tie", "fas fa-sitemap",
                "fas fa-pen-fancy", "fas fa-chart-line", "fas fa-magic", "fas fa-compass"];

            var iconHtml = ICONS.map(function (ic) {
                return '<button type="button" class="emp-icon-opt' + (ic === avatar ? " on" : "") +
                    '" data-icon="' + ic + '" aria-label="头像 ' + (ICONS.indexOf(ic) + 1) + '"><i class="' + ic + '" aria-hidden="true"></i></button>';
            }).join("");
            var toolOptions = JSON.parse($("employeeToolOptions").dataset.options);
            var toolHtml = toolOptions.map(function (t) {
                var on = tools.indexOf(t.id) >= 0;
                return '<label class="emp-tool-chip' + (on ? " on" : "") + '"><input type="checkbox" lay-ignore value="' + esc(t.id) + '"' +
                    (on ? " checked" : "") + '><i aria-hidden="true" class="' + esc(t.icon) + '"></i><span class="emp-tool-label">' + esc(t.label) + "</span></label>";
            }).join("");
            var knowledgeOptions = JSON.parse($("employeeToolOptions").dataset.knowledgeOptions || "[]");
            var knowledgeIds = (row.rag_kb_ids || []).map(String);
            var availableKnowledgeIds = knowledgeOptions.map(function (doc) { return String(doc.id); });
            var missingKnowledgeCount = knowledgeIds.filter(function (id, index) {
                return knowledgeIds.indexOf(id) === index && availableKnowledgeIds.indexOf(id) < 0;
            }).length;
            var knowledgeHtml = knowledgeOptions.map(function (doc) {
                var on = knowledgeIds.indexOf(String(doc.id)) >= 0;
                return '<label class="emp-knowledge-option' + (on ? ' on' : '') + '">' +
                    '<input type="checkbox" lay-ignore value="' + esc(doc.id) + '"' + (on ? ' checked' : '') + '>' +
                    '<i class="fas fa-book" aria-hidden="true"></i><span class="emp-knowledge-title">' +
                    '<span class="emp-knowledge-title-text">' + esc(doc.title) + '</span></span></label>';
            }).join("") || '<div class="emp-knowledge-empty">暂无知识文档，<a href="/admin/knowledge" target="_blank" rel="noopener">前往知识仓库添加</a></div>';

            function linkedHtml() {
                return linkFiles.map(function (f, idx) {
                    return '<span class="emp-linked-chip"><i class="fab fa-markdown"></i> ' + esc(f) +
                        '<button type="button" class="x" data-unlink="' + idx + '" aria-label="移除 ' + esc(f) + '">×</button></span>';
                }).join("") || '<span class="tip" style="margin:0;">未关联文件，可按需添加。</span>';
            }

            function field(name, label, value, placeholder) {
                return '<div class="emp-config-field"><label for="emp-field-' + name + '">' + label + '</label>' +
                    '<input id="emp-field-' + name + '" name="' + name + '" class="layui-input" value="' + esc(value || '') + '" placeholder="' + esc(placeholder || '') + '"></div>';
            }
            var html = `
                <div class="layui-form emp-form emp-config-form" lay-filter="empForm">
                    <div class="emp-config-identity">
                        <details class="emp-avatar-menu">
                            <summary aria-label="更换头像"><span class="emp-config-avatar"><i id="empCurrentIcon" class="${esc(avatar)}" aria-hidden="true"></i></span><span>更换</span></summary>
                            <div class="emp-icon-picker" id="empIconPicker" role="group" aria-label="选择头像">${iconHtml}</div>
                        </details>
                        <div class="emp-config-name">${field('name', '员工名称', row.name, '填写数字员工名称')}</div>
                        <div class="emp-config-enabled"><label>启用状态</label><input type="checkbox" name="enabled" lay-skin="switch" lay-text="启用|停用" ${row.enabled === 0 ? '' : 'checked'}></div>
                        <div class="emp-config-description">${field('description', '简介', row.description, '一句话说明职责（可选）')}</div>
                    </div>
                    <div class="emp-config-tabs" role="tablist" aria-label="数字员工配置">
                        <button type="button" role="tab" id="emp-tab-prompt" data-config-tab="prompt" aria-controls="emp-panel-prompt" aria-selected="true">提示词</button>
                        <button type="button" role="tab" id="emp-tab-knowledge" data-config-tab="knowledge" aria-controls="emp-panel-knowledge" aria-selected="false" tabindex="-1">知识与工具</button>
                        <button type="button" role="tab" id="emp-tab-advanced" data-config-tab="advanced" aria-controls="emp-panel-advanced" aria-selected="false" tabindex="-1">高级设置</button>
                    </div>
                    <div class="emp-config-panels">
                        <section id="emp-panel-prompt" role="tabpanel" aria-labelledby="emp-tab-prompt" class="emp-config-panel">
                            <div class="emp-config-section-head"><h3>提示词</h3><p>定义职责、回答方式与边界</p></div>
                            ${MdEditor.html("empInstr", instructions)}
                            <details class="emp-config-files">
                                <summary><i class="fas fa-paperclip" aria-hidden="true"></i>关联提示词文件<span id="empLinkedCount"></span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary>
                                <div class="emp-config-file-body">
                                    <p class="tip">文件内容随提示词载入，与可检索的知识文档分开配置。</p>
                                    <div class="emp-ws-row"><input type="text" id="empBrowsePathInput" class="layui-input" aria-label="浏览子目录" placeholder="留空浏览 workspace 根目录"><button type="button" class="layui-btn layui-btn-primary" id="empBrowseBtn">浏览文件</button></div>
                                    <div class="emp-linked" id="empLinkedBox">${linkedHtml()}</div>
                                </div>
                            </details>
                        </section>
                        <section id="emp-panel-knowledge" role="tabpanel" aria-labelledby="emp-tab-knowledge" class="emp-config-panel" hidden>
                            <div class="emp-config-knowledge-grid">
                                <div class="emp-config-documents">
                                    <div class="emp-config-section-head emp-config-heading-row"><h3>知识文档</h3><span id="empKnowledgeCount" role="status" aria-live="polite"></span></div>
                                    <input type="search" id="empKnowledgeSearch" class="layui-input" aria-label="搜索知识文档" placeholder="搜索文档">
                                    <div class="emp-knowledge-list" id="empKnowledgeOptions">${knowledgeHtml}</div>
                                    <p id="empKnowledgeNoResults" class="tip" hidden>没有匹配的知识文档</p>
                                    <p class="tip">最多绑定 30 份文档</p>
                                    ${missingKnowledgeCount ? '<div class="emp-knowledge-warning">原绑定中有 ' + missingKnowledgeCount + ' 份文档已不可用，保存时将移除。</div>' : ''}
                                </div>
                                <div class="emp-config-tool-section">
                                    <div class="emp-config-section-head"><h3>可用工具</h3></div>
                                    <div class="emp-tools" id="empToolChips">${toolHtml}</div>
                                    <p class="tip" id="empKnowledgeToolHint">勾选校园知识库检索后，可主动检索已绑定文档。</p>
                                </div>
                            </div>
                        </section>
                        <section id="emp-panel-advanced" role="tabpanel" aria-labelledby="emp-tab-advanced" class="emp-config-panel" hidden>
                            <div class="emp-config-section-head"><h3>模型与工作空间</h3></div>
                            ${field('model_binding', '模型绑定', row.model_binding, '填写引擎编号，留空使用默认模型')}
                            ${field('workspace_path', '目录路径', row.workspace_path || 'workspace', '相对项目根目录的路径')}
                            <p class="tip">用户记忆与会话按用户隔离保存在工作空间。</p>
                            <div class="emp-config-section-head emp-config-memory-head"><h3>记忆设置</h3></div>
                            <div class="emp-config-memory-row"><span>长期记忆</span><input type="checkbox" name="enable_long_term_memory" lay-skin="switch" lay-text="开启|关闭" ${row.enable_long_term_memory === 0 ? '' : 'checked'}></div>
                            <div class="emp-config-memory-row"><span>经验记忆</span><input type="checkbox" name="enable_experience_capture" lay-skin="switch" lay-text="开启|关闭" ${row.enable_experience_capture === 0 ? '' : 'checked'}></div>
                        </section>
                    </div>
                </div>`;

            var formDom, initialSnapshot, saving = false, resizeDialog;
            function selectTab(name, focus) {
                formDom.querySelectorAll('[data-config-tab]').forEach(function (tab) {
                    var selected = tab.dataset.configTab === name;
                    tab.setAttribute('aria-selected', String(selected));
                    tab.tabIndex = selected ? 0 : -1;
                    formDom.querySelector('#' + tab.getAttribute('aria-controls')).hidden = !selected;
                    if (selected && focus) tab.focus();
                });
            }
            function collectPayload() {
                function value(name) { return formDom.querySelector('[name="' + name + '"]').value.trim(); }
                function checked(name) { return formDom.querySelector('[name="' + name + '"]').checked ? 1 : 0; }
                return {
                    name: value('name'), description: value('description'), avatar: currentIcon,
                    instructions: editor.getText(), link_files: linkFiles.slice(),
                    tools: Array.from(formDom.querySelectorAll('#empToolChips input:checked'), function (cb) { return cb.value; }),
                    rag_kb_ids: Array.from(formDom.querySelectorAll('#empKnowledgeOptions input:checked'), function (cb) { return cb.value; }),
                    workspace_path: value('workspace_path') || 'workspace', model_binding: value('model_binding'),
                    enabled: checked('enabled'), enable_long_term_memory: checked('enable_long_term_memory'),
                    enable_experience_capture: checked('enable_experience_capture')
                };
            }
            function dismiss(index) {
                if (saving) return false;
                if (initialSnapshot !== JSON.stringify(collectPayload())) {
                    L.layer.confirm('有未保存的更改，确定放弃吗？', {title: '关闭配置', btn: ['放弃更改', '继续编辑']}, function (confirmation) {
                        L.layer.close(confirmation);
                        L.layer.close(index);
                    });
                } else L.layer.close(index);
                return false;
            }

            L.layer.open({
                type: 1,
                title: isEdit ? "配置数字员工 · " + esc(row.name) : "新增数字员工",
                area: [Math.min(1120, window.innerWidth - 24) + "px", Math.min(820, window.innerHeight - 32) + "px"],
                skin: "emp-config-layer",
                resize: false,
                cancel: function (index) { return dismiss(index); },
                btn2: function (index) { return dismiss(index); },
                end: function () { window.removeEventListener('resize', resizeDialog); },
                shadeClose: false,
                content: html,
                btn: ["保存", "取消"],
                success: function (layero, layerIndex) {
                    var dom = toDom(layero);
                    formDom = dom.querySelector('.emp-config-form');
                    resizeDialog = function () {
                        var width = Math.min(1120, window.innerWidth - 24), height = Math.min(820, window.innerHeight - 32);
                        L.layer.style(layerIndex, {width: width + 'px', height: height + 'px', left: (window.innerWidth - width) / 2 + 'px', top: (window.innerHeight - height) / 2 + 'px'});
                    };
                    window.addEventListener('resize', resizeDialog);
                    formDom.querySelectorAll('[data-config-tab]').forEach(function (tab, index, tabs) {
                        tab.addEventListener('click', function () { selectTab(tab.dataset.configTab); });
                        tab.addEventListener('keydown', function (event) {
                            var next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
                            if (next >= 0) { event.preventDefault(); selectTab(tabs[next].dataset.configTab, true); }
                        });
                    });
                    formDom.addEventListener('keydown', function (event) {
                        if (event.key === 'Escape') {
                            var avatars = formDom.querySelector('.emp-avatar-menu');
                            var formats = formDom.querySelector('.emp-md-more');
                            if (formats.open) { formats.open = false; formats.querySelector('summary').focus(); }
                            else if (avatars.open) { avatars.open = false; avatars.querySelector('summary').focus(); }
                            else dismiss(layerIndex);
                            event.stopPropagation(); event.preventDefault();
                        }
                    });
                    L.form.render(null, "empForm");
                    editor = MdEditor.bind("empInstr");

                    // 头像图标选择
                    dom.querySelector("#empIconPicker").addEventListener("click", function (e) {
                        var b = e.target.closest("[data-icon]");
                        if (!b) return;
                        currentIcon = b.getAttribute("data-icon");
                        dom.querySelector('#empCurrentIcon').className = currentIcon;
                        dom.querySelector('.emp-avatar-menu').open = false;
                        dom.querySelector('.emp-avatar-menu summary').focus();
                        dom.querySelectorAll(".emp-icon-opt").forEach(function (o) { o.classList.remove("on"); });
                        b.classList.add("on");
                    });
                    // 工具链路复选
                    dom.querySelector("#empToolChips").addEventListener("change", function (e) {
                        var cb = e.target.closest("input[type=checkbox]");
                        if (!cb) return;
                        cb.closest(".emp-tool-chip").classList.toggle("on", cb.checked);
                    });
                    var knowledgeBox = dom.querySelector("#empKnowledgeOptions");
                    knowledgeBox.querySelectorAll('.emp-knowledge-option').forEach(function (option) {
                        option.title = option.textContent.trim();
                    });
                    dom.querySelector('#empKnowledgeSearch').addEventListener('input', function () {
                        var query = this.value.trim().toLocaleLowerCase(), visible = 0;
                        knowledgeBox.querySelectorAll('.emp-knowledge-option').forEach(function (option) {
                            option.hidden = !option.textContent.toLocaleLowerCase().includes(query);
                            if (!option.hidden) visible++;
                        });
                        dom.querySelector('#empKnowledgeNoResults').hidden = !query || visible > 0 || !knowledgeBox.querySelector('.emp-knowledge-option');
                    });
                    function updateKnowledgeCount() {
                        var count = knowledgeBox.querySelectorAll('input[type="checkbox"]:checked').length;
                        var countEl = dom.querySelector("#empKnowledgeCount");
                        countEl.textContent = '已选 ' + count + ' / 30';
                        countEl.classList.toggle('is-over-limit', count > 30);
                        dom.querySelector('#empKnowledgeToolHint').textContent = count ? '勾选校园知识库检索后，可主动检索已绑定文档。' : '尚未绑定知识文档，校园知识库检索暂不可用。';
                    }
                    knowledgeBox.addEventListener("change", function (e) {
                        var cb = e.target.closest('input[type="checkbox"]');
                        if (!cb) return;
                        if (cb.checked && knowledgeBox.querySelectorAll('input[type="checkbox"]:checked').length > 30) {
                            cb.checked = false;
                            L.layer.msg('每位助理最多绑定 30 份知识文档', { icon: 2 });
                        }
                        cb.closest('.emp-knowledge-option').classList.toggle('on', cb.checked);
                        updateKnowledgeCount();
                    });
                    updateKnowledgeCount();
                    // 关联文件：加入 / 移除
                    function renderLinked() {
                        dom.querySelector("#empLinkedBox").innerHTML = linkedHtml();
                        dom.querySelector('#empLinkedCount').textContent = linkFiles.length ? '已关联 ' + linkFiles.length + ' 个文件' : '未关联文件';
                    }
                    dom.querySelector("#empBrowseBtn").addEventListener("click", function () {
                        var startPath = (dom.querySelector("#empBrowsePathInput").value || "").trim().replace(/^\/+|\/+$/g, "");
                        Browse.open(dom, function (f) {
                            if (linkFiles.indexOf(f) < 0) linkFiles.push(f);
                            renderLinked();
                        }, startPath);
                    });
                    dom.querySelector("#empLinkedBox").addEventListener("click", function (e) {
                        var x = e.target.closest("[data-unlink]");
                        if (!x) return;
                        linkFiles.splice(parseInt(x.getAttribute("data-unlink"), 10), 1);
                        renderLinked();
                    });
                    renderLinked();
                    initialSnapshot = JSON.stringify(collectPayload());
                },
                yes: function (index, layero) {
                    if (saving) return false;
                    var payload = collectPayload();
                    if (payload.rag_kb_ids.length > 30) {
                        selectTab('knowledge'); L.layer.msg('每位助理最多绑定 30 份知识文档', { icon: 2 }); return false;
                    }
                    if (!payload.name) {
                        formDom.querySelector('[name="name"]').focus(); L.layer.msg('请填写数字员工名称', { icon: 2 }); return false;
                    }
                    if (!payload.instructions.trim() && !payload.link_files.length) {
                        selectTab('prompt'); formDom.querySelector('#empInstr-text').focus();
                        L.layer.msg('提示词与关联文件至少配置一项', { icon: 2 }); return false;
                    }
                    saving = true;
                    var saveButton = toDom(layero).querySelector('.layui-layer-btn0');
                    saveButton.setAttribute('aria-disabled', 'true');
                    saveButton.textContent = '保存中…';
                    var url = isEdit ? "/api/admin/employees/" + row.id : "/api/admin/employees";
                    api("POST", url, payload).then(function () {
                        L.layer.msg("已保存", { icon: 1 });
                        L.layer.close(index);
                        self.load(isEdit ? self.page : 1);
                    }).catch(function (error) {
                        // api already shows the server error; keep all edits available for correction.
                        var message = error && error.error || '';
                        if (/知识|文档/.test(message)) selectTab('knowledge');
                        else if (/模型|目录|工作空间/.test(message)) selectTab('advanced');
                    }).finally(function () {
                        saving = false;
                        saveButton.setAttribute('aria-disabled', 'false');
                        saveButton.textContent = '保存';
                    });
                    return false; // 请求成功后手动关闭，失败保留弹层
                }
            });
        },

        /* ---------- 启停开关 / 设默认 / 删除 ---------- */
        toggle: function (id, enabled) {
            var self = this;
            api("POST", "/api/admin/employees/" + id + "/toggle", { enabled: enabled }).then(function () {
                L.layer.msg(enabled ? "已启用" : "已停用", { icon: 1 });
                self.load(self.page);
            }).catch(function () {
                self.load(self.page); // 失败回滚开关显示
            });
        },

        setDefault: function (row) {
            var self = this;
            L.layer.confirm("把「" + esc(row.name) + "」设为默认数字员工？前台智能体对话将按它的配置运行。",
                { icon: 3, title: "设为默认" }, function (index) {
                    L.layer.close(index);
                    api("POST", "/api/admin/employees/" + row.id + "/default").then(function () {
                        L.layer.msg("已设为默认数字员工", { icon: 1 });
                        self.load(self.page);
                    }).catch(function () {});
                });
        },

        del: function (row) {
            var self = this;
            var tip = "确认删除数字员工「" + esc(row.name) + "」？" +
                (row.is_default ? "它是当前默认员工，删除后默认位将自动让给下一个启用员工。" : "");
            L.layer.confirm(tip, { icon: 3, title: "操作确认" }, function (index) {
                L.layer.close(index);
                api("DELETE", "/api/admin/employees/" + row.id).then(function () {
                    L.layer.msg("已删除", { icon: 1 });
                    self.load(self.page);
                }).catch(function () {});
            });
        }
    };

    /* 卡片开关事件：全局委托（form.on 只注册一次，按 lay-filter 命中卡片内开关）
       注意 lay-skin="switch" 的开关 layui 派发的是 switch(filter) 事件，
       checkbox(filter) 只对 lay-skin="primary" 生效，写错会「只切外观不发消息」 */
    function bindSwitchEvents() {
        L.form.on("switch(empToggle)", function (data) {
            var el = data.elem;
            var id = parseInt(el.getAttribute("data-id"), 10);
            if (!id) return;
            EmployeeModule.toggle(id, el.checked ? 1 : 0);
        });
    }

    function boot() {
        if (!/^\/admin\/employees\/?$/.test(location.pathname)) return;
        layui.use(["layer", "form", "laypage"], function () {
            L.layer = layui.layer;
            L.form = layui.form;
            L.laypage = layui.laypage;
            bindSwitchEvents();
            EmployeeModule.init();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
