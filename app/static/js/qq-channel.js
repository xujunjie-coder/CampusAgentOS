(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    if (!$('qqForm')) return;
    var runId = null, page = 1, timer = null, loading = false, generation = 0;
    var openReview = null, commentTimer = null, connectionTimer = null, searchBusy = false;
    var states = {queued:'等待启动', running:'采集中', cancelling:'正在停止', stopped:'已停止',
        finished:'检索结束', failed:'检索失败', interrupted:'服务重启中断'};
    var reviews = {pending:'待审核', feedback:'普通反馈 / 无需处理', concern:'需要核实'};
    function el(tag, text, cls) {
        var node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    }
    function api(url, body) {
        var opt = {headers:{}};
        if (body) {
            var token = document.querySelector('#adminLogoutForm input[name="_xsrf"]');
            opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json';
            opt.headers['X-Xsrftoken'] = token ? token.value : '';
            opt.body = JSON.stringify(body);
        }
        return fetch(url, opt).then(function (r) { return r.json().then(function (d) {
            if (!r.ok || !d.ok) throw new Error(d.error || '请求失败'); return d;
        }); });
    }
    function error(e) { $('qqProgress').textContent = e.message; $('qqProgress').hidden = false; }
    function updateDateState() {
        var start = $('qqStartDate'), end = $('qqEndDate');
        var reversed = Boolean(start.value && end.value && start.value > end.value);
        end.setCustomValidity(reversed ? '结束日期不能早于开始日期' : '');
        end.setAttribute('aria-invalid', String(reversed));
        var valid = Boolean(start.value && end.value && start.validity.valid && end.validity.valid);
        var status = $('qqDateStatus');
        status.textContent = reversed ? '结束日期不能早于开始日期' : valid ? '' : '请先选择完整日期范围';
        status.hidden = valid;
        status.classList.toggle('is-error', reversed);
        $('qqRunBtn').disabled = searchBusy || loading || !valid;
        return valid;
    }
    function chooseDateRange(days) {
        var end = new Date(), start = new Date(end);
        start.setDate(start.getDate() - days + 1);
        function localDate(date) {
            return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
        }
        $('qqStartDate').value = localDate(start);
        $('qqEndDate').value = localDate(end);
        updateDateState();
    }
    function busy(on) {
        var button = $('qqRunBtn');
        searchBusy = on;
        updateDateState();
        button.setAttribute('aria-busy', String(on));
        button.querySelector('i').className = on ? 'fas fa-spinner qq-search-spinner' : 'fas fa-search';
        button.querySelector('span').textContent = on ? '搜索中…' : '搜索';
        $('qqStopBtn').disabled = !on;
        $('qqStopBtn').hidden = !on;
    }
    function loadHistory(selectLatest) {
        return api('/api/collect/qq/runs').then(function (data) {
            var old = runId;
            $('qqHistory').replaceChildren();
            data.list.forEach(function (r) {
                var option = el('option', '#' + r.id + ' · ' + r.channel + ' · ' + r.options.keywords.join('、') + ' · ' + (states[r.status] || r.status));
                option.value = r.id; $('qqHistory').appendChild(option);
            });
            if (!data.list.length) { $('qqHistory').appendChild(el('option', '暂无任务')); return; }
            runId = selectLatest || !old ? data.list[0].id : old;
            $('qqHistory').value = String(runId);
            return loadRun();
        });
    }
    function loadChannelSources() {
        return api('/api/collect/qq/sources').then(function(data){
            var select=$('qqChannel'), previous=select.value;
            var requested=new URL(window.location.href).searchParams.get('channel');
            select.replaceChildren();
            data.list.forEach(function(source){
                var option=el('option',source.name+' · '+source.channel);
                option.value=source.channel; select.appendChild(option);
            });
            if(!data.list.length) {
                var empty=el('option','请先在信源管理中添加并启用 QQ 频道');empty.value='';select.appendChild(empty);
            } else if(data.list.some(function(s){return s.channel===(previous || requested);})) select.value=previous || requested;
            select.disabled=!data.list.length;
        });
    }
    function safeLink(url) {
        try { var u = new URL(url); return u.protocol === 'https:' && u.host === 'pd.qq.com' ? u.href : ''; }
        catch (e) { return ''; }
    }
    function closeReview() {
        clearTimeout(commentTimer); openReview=null;
        var dialog=$('qqReviewDialog');
        if (dialog && dialog.open && dialog.close) dialog.close();
    }
    function showReview(review,data,gallery) {
        var item=review.item, audit=review.audit;
        var thread = el('div',null,'qq-thread');
        var post = el('section',null,'qq-thread-post');
        var header = el('div',null,'qq-thread-author');
        header.appendChild(authorAvatar(item.author));
        var byline = el('div');
        byline.append(el('strong',item.author || '频道帖子'),el('small',item.published_at || '时间未知'));
        var link = el('a','在 QQ 查看原帖','qq-thread-link');
        link.href=safeLink(item.url); link.target='_blank'; link.rel='noopener noreferrer';
        header.append(byline,link); post.appendChild(header);
        var body = data.post_is_excerpt === false && typeof data.post_content === 'string' ? data.post_content : item.content;
        post.append(el('div',body,'qq-thread-body'),gallery);
        var commentArea=el('section',null,'qq-comments');
        commentArea.setAttribute('aria-label','帖子评论');
        renderComments(commentArea,review,data);
        var tools=el('details',null,'qq-thread-review');
        audit.hidden = false;
        tools.appendChild(el('summary','整帖审核')); tools.appendChild(audit);
        post.appendChild(tools); thread.append(post,commentArea);
        review.area=commentArea;
        $('qqReviewContent').replaceChildren(thread);
    }
    function renderItem(item, inComments) {
        if (inComments) return renderComment(item);
        var card = el('article', null, 'qq-result');
        var header = el('div', null, 'qq-result-header');
        if (item.kind !== 'post') header.appendChild(el('strong', ({comment:'评论',reply:'回复'})[item.kind] || '内容'));
        header.appendChild(el('span', item.author ? item.author + ' · ' + (item.published_at || '时间未知') : (item.published_at || '时间未知')));
        var link = el('a', '查看原帖');
        link.href = safeLink(item.url); link.target = '_blank'; link.rel = 'noopener noreferrer';
        header.appendChild(link); card.appendChild(header);
        card.appendChild(el('span', item.matched.join('、'), 'qq-source-tag'));
        if (item.kind === 'post' && item.metadata && item.metadata.match_source) {
            var metrics=el('div',null,'qq-metrics');
            [['fire','热度',item.heat],['thumbs-up','赞',item.metadata.likes],['comment','评论',item.metadata.comments],['share','转发',item.metadata.shares]].forEach(function(m){
                var metric=el('span'); metric.title=m[1]; metric.setAttribute('aria-label',m[1]+' '+m[2]);
                var icon=el('i',null,'fas fa-'+m[0]); icon.setAttribute('aria-hidden','true'); metric.appendChild(icon); metric.appendChild(el('span',String(m[2]))); metrics.appendChild(metric);
            });
            card.appendChild(metrics);
        }
        card.appendChild(el('p', item.content, 'qq-original'));
        if (item.context) {
            var details = el('details'); details.appendChild(el('summary', '查看原帖及父评论上下文'));
            details.appendChild(el('p', item.context, 'qq-original')); card.appendChild(details);
        }
        var audit = el('div',null,'qq-audit');
        if (item.kind === 'post' && !inComments) {
            var review = el('button','查看帖子与评论 →','pager-btn'); review.type = 'button'; review.title='查看全文和评论';
            audit.hidden = true;
            review.addEventListener('click',function () {
                openReview = {runId:runId,itemId:item.id,item:item,audit:audit,page:1};
                requestComments(openReview);
            });
            card.appendChild(review);
        }
        var ai = el('div', null, 'qq-ai');
        var finding = item.analysis || {};
        if (finding.category) {
            var labels = {feedback:'普通反馈',verify:'事实指控待核实',safety:'疑似安全或行为问题',uncertain:'无法判断',error:'未能完成初筛'};
            ai.appendChild(el('p', 'AI 初筛（供参考）：' + (labels[finding.category] || finding.category) + ' · ' + finding.reason));
            if (finding.evidence) ai.appendChild(el('p', '原文依据：' + finding.evidence));
        }
        var analyze = el('button', 'AI 辅助初筛', 'pager-btn'); analyze.type = 'button';
        analyze.addEventListener('click', function () {
            var selectedRun = runId;
            analyze.disabled = true; analyze.textContent = '正在分析…';
            api('/api/collect/qq/runs/' + selectedRun + '/items/' + item.id + '/analyze', {}).then(function () {
                analyze.blur();
                if (runId === selectedRun) return loadRun();
            }).catch(error).finally(function () { analyze.disabled = false; analyze.textContent = 'AI 辅助初筛'; });
        });
        ai.appendChild(analyze); audit.appendChild(ai);
        var row = el('div', null, 'qq-review-row');
        var select = el('select'); select.setAttribute('aria-label', '人工审核结果');
        Object.keys(reviews).forEach(function (k) { var opt = el('option', reviews[k]); opt.value = k; select.appendChild(opt); });
        select.value = item.review_status;
        var reason = el('input'); reason.placeholder = '人工核实说明（标记需要核实时必填）';
        reason.maxLength = 1000; reason.value = item.reason || ''; reason.setAttribute('aria-label', '人工核实说明');
        var button = el('button', '保存审核', 'pager-btn'); button.type = 'button';
        button.addEventListener('click', function () {
            var selectedRun = runId;
            button.disabled = true;
            api('/api/collect/qq/runs/' + selectedRun + '/items/' + item.id + '/review',
                {status:select.value, reason:reason.value}).then(function () {
                button.blur();
                if (runId === selectedRun) return loadRun();
            }).catch(error).finally(function () { button.disabled = false; });
        });
        row.append(select, reason, button); audit.appendChild(row);
        if (item.kind === 'post' && openReview && openReview.runId === runId && openReview.itemId === item.id) {
            if (openReview.area) {
                audit.hidden = false;
                openReview.audit.replaceWith(audit);
            }
            openReview.item = item;
            openReview.audit = audit;
        }
        if (!audit.parentNode) card.appendChild(audit);
        if (item.reviewer) card.appendChild(el('small', '审核人：' + item.reviewer + ' · ' + item.reviewed_at));
        return card;
    }
    function authorAvatar(name) {
        var avatar=el('span',Array.from(name || '访客')[0],'qq-reader-avatar');
        avatar.setAttribute('aria-hidden','true');
        return avatar;
    }
    function renderPostImages(gallery,images) {
        var urls=Array.from(new Set((Array.isArray(images)?images:[]).filter(function(source){
            try { var url=new URL(source); return url.protocol==='https:' && !url.username; }
            catch(e) { return false; }
        })));
        return Promise.all(urls.map(function(source,index){
            var link=el('a',null,'qq-post-image');
            link.href=source; link.target='_blank'; link.rel='noopener noreferrer';
            link.setAttribute('aria-label','查看帖子图片 '+(index+1)+' 原图');
            var image=el('img'); image.alt='帖子图片 '+(index+1);
            image.referrerPolicy='no-referrer'; image.src=source;
            link.appendChild(image); gallery.appendChild(link);
            var imageTimer;
            var timeout=new Promise(function(resolve,reject){imageTimer=setTimeout(reject,15000);});
            return Promise.race([image.decode(),timeout]).catch(function(){
                link.replaceChildren(el('span','图片加载失败，点击查看原图','qq-image-error'));
            }).finally(function(){clearTimeout(imageTimer);});
        }));
    }
    function renderComment(item) {
        var row=el('article',null,'qq-reader-comment'+(item.kind==='reply'?' is-reply':''));
        row.appendChild(authorAvatar(item.author));
        var content=el('div',null,'qq-reader-comment-main');
        var byline=el('div',null,'qq-reader-byline');
        byline.append(el('strong',item.author || '频道用户'),el('time',item.published_at || ''));
        content.append(byline,el('p',item.content,'qq-reader-text'));
        if (item.metadata && item.metadata.likes != null) content.appendChild(el('small','♡ '+item.metadata.likes,'qq-reader-likes'));
        row.appendChild(content);
        return row;
    }
    function renderCommentThreads(rows) {
        var list=el('div',null,'qq-reader-list'), parents=new Map(), replies=new Map();
        rows.forEach(function(row){ if(row.kind!=='reply') parents.set(row.external_id,row); });
        rows.forEach(function(row){
            if(row.kind==='reply' && parents.has(row.parent_id)) {
                if(!replies.has(row.parent_id)) replies.set(row.parent_id,[]);
                replies.get(row.parent_id).push(row);
            }
        });
        rows.forEach(function(row){
            if(row.kind==='reply' && parents.has(row.parent_id)) return;
            var comment=renderComment(row), children=replies.get(row.external_id) || [];
            if(children.length) {
                var group=el('div',null,'qq-reader-replies');
                group.appendChild(renderComment(children[0]));
                if(children.length>1) {
                    var more=el('details',null,'qq-reader-more');
                    more.appendChild(el('summary','展开 '+(children.length-1)+' 条回复'));
                    children.slice(1).forEach(function(reply){more.appendChild(renderComment(reply));});
                    group.appendChild(more);
                }
                comment.children[1].appendChild(group);
            }
            list.appendChild(comment);
        });
        return list;
    }
    function renderComments(area,review,data) {
        var p=data.job.progress || {}, items=data.items;
        area.replaceChildren();
        var heading=el('div',null,'qq-reader-heading');
        heading.append(el('h3','评论'+(p.expected_comments == null ? '' : ' '+p.expected_comments)),el('span','已读取 '+(p.scanned_comments || 0)+' 条'));
        area.appendChild(heading);
        (p.warnings || []).forEach(function (w) { area.appendChild(el('p',w,'panel-tip')); });
        area.appendChild(renderCommentThreads(items.list));
        if (!items.list.length) area.appendChild(el('p','当前尚无已读取评论。'));
        var pages=Math.max(1,Math.ceil(items.total/items.page_size));
        review.page=items.page || review.page;
        if (pages <= 1) return;
        var pager=el('div',null,'qq-pagination');
        var previous=el('button','上一页','pager-btn'), next=el('button','下一页','pager-btn');
        previous.type=next.type='button'; previous.disabled=review.page<=1; next.disabled=review.page>=pages;
        previous.addEventListener('click',function(){review.page--;loadComments(review);});
        next.addEventListener('click',function(){review.page++;loadComments(review);});
        pager.append(previous,el('span',review.page+'/'+pages+' 页'),next);
        area.appendChild(pager);
    }
    function reviewIsOpen(review) {
        return openReview === review && review.runId === runId && $('qqReviewDialog').open;
    }
    function showCommentError(review,message) {
        if (!reviewIsOpen(review)) return;
        var panel=el('div',null,review.area ? '' : 'qq-review-state');
        var status=el('p',message,'qq-reader-status');
        status.setAttribute('role','alert');
        var retry=el('button','重试读取本帖评论','pager-btn');
        retry.type='button';
        retry.addEventListener('click',function(){
            retry.disabled=true;
            if (review.area) loadComments(review);
            else requestComments(review);
        });
        panel.append(status,retry);
        (review.area || $('qqReviewContent')).replaceChildren(panel);
    }
    function requestComments(review) {
        clearTimeout(commentTimer);
        var loading=el('div',null,'qq-review-state');
        loading.setAttribute('role','status');
        var spinner=el('i',null,'fas fa-spinner qq-search-spinner');
        spinner.setAttribute('aria-hidden','true');
        loading.append(spinner,el('p','正在加载帖子和评论…'));
        $('qqReviewContent').replaceChildren(loading);
        var dialog=$('qqReviewDialog');
        if (!dialog.open) dialog.showModal();
        return api('/api/collect/qq/runs/' + review.runId + '/items/' + review.itemId + '/comments',{}).then(function () {
            return loadComments(review);
        }).catch(function(e){showCommentError(review,e.message);});
    }
    function loadComments(review) {
        if (!reviewIsOpen(review)) return;
        var selectedPage=review.page;
        return api('/api/collect/qq/runs/' + review.runId + '/items/' + review.itemId + '/comments?page=' + selectedPage).then(function (data) {
            if (!reviewIsOpen(review) || review.page !== selectedPage) return;
            var job=data.job;
            if (job && ['queued','running'].indexOf(job.status)!==-1) {
                commentTimer=setTimeout(function(){loadComments(review);},1000);
                return;
            }
            if (!job || job.status !== 'finished') {
                showCommentError(review,job && job.message || '帖子和评论加载失败，请重试');
                return;
            }
            if (review.area) {
                renderComments(review.area,review,data);
                return;
            }
            var gallery=el('div',null,'qq-post-gallery');
            var images=Array.isArray(data.post_images) ? data.post_images : (review.item.metadata || {}).images;
            return renderPostImages(gallery,images).then(function(){
                if (reviewIsOpen(review)) showReview(review,data,gallery);
            });
        }).catch(function(e){
            if (review.page === selectedPage) showCommentError(review,e.message);
        });
    }
    function loadConnection() {
        clearTimeout(connectionTimer);
        return api('/api/collect/qq/connection').then(function(data){
            var status=data.connection.status;
            $('qqConnectionStatus').textContent=({connected:'已连接',connecting:'等待登录',unknown:'待连接',error:'连接失败'})[status] || '待连接';
            $('qqConnectionStatus').title=data.connection.message;
            $('qqConnectionStatus').dataset.state=status;
            $('qqConnectBtn').textContent=status==='connected'?'重新连接':'连接 QQ';
            $('qqConnectBtn').disabled=data.connection.status==='connecting';
            if(data.connection.status==='connecting') connectionTimer=setTimeout(function(){loadConnection().catch(error);},2500);
        });
    }
    function renderPager(pages, total) {
        var pager=$('qqPager'); pager.replaceChildren();
        if (!total) return;
        function button(label,target,disabled,active,accessibleLabel) {
            var node=el('button',label,'pager-btn'+(active?' active':'')); node.type='button'; node.disabled=disabled;
            node.setAttribute('aria-label',accessibleLabel || '第 '+target+' 页');
            if(active) node.setAttribute('aria-current','page');
            if(!disabled && !active) node.addEventListener('click',function(){closeReview();page=target;loadRun().catch(error);});
            pager.appendChild(node);
        }
        button('‹',page-1,page<=1,false,'上一页');
        var last=0;
        for(var p=1;p<=pages;p++) {
            if(p!==1 && p!==pages && Math.abs(p-page)>1) continue;
            if(p-last>1) pager.appendChild(el('span','…','pager-ellipsis'));
            button(String(p),p,false,p===page); last=p;
        }
        button('›',page+1,page>=pages,false,'下一页');
    }
    function loadRun(force) {
        clearTimeout(timer);
        if (!runId) return Promise.resolve();
        var requestGeneration = ++generation;
        return api('/api/collect/qq/runs/' + runId + '?page=' + page + '&review_status=' + encodeURIComponent($('qqReviewFilter').value)).then(function (data) {
            if (requestGeneration !== generation) return;
            var r = data.run, p = r.progress || {};
            page=data.items.page;
            var active = ['queued','running','cancelling'].indexOf(r.status) !== -1;
            busy(active); $('qqStopBtn').disabled = !active || r.status === 'cancelling';
            $('qqProgress').textContent = (states[r.status] || r.status);
            $('qqProgress').title=r.message;
            $('qqProgress').hidden = ['failed','interrupted'].indexOf(r.status) === -1;
            if (r.status==='failed' || r.status==='interrupted') $('qqProgress').textContent+=' · '+r.message;
            var coverage = $('qqCoverage'); coverage.replaceChildren();
            var stats=el('div',null,'qq-stats');
            [['发现',p.discovered_posts || 0],['已读取',p.scanned_posts || 0],['结果',p.matched || 0]].forEach(function(s){var stat=el('span');stat.appendChild(el('strong',String(s[1])));stat.appendChild(el('span',s[0]));stats.appendChild(stat);});
            coverage.appendChild(stats);
            // Do not replace an actively edited review while a background run is polling.
            if (force === true || (!$('qqResults').contains(document.activeElement) && !$('qqReviewDialog').contains(document.activeElement))) {
                $('qqResults').replaceChildren();
                data.items.list.forEach(function (it) { $('qqResults').appendChild(renderItem(it)); });
                if (!data.items.list.length) $('qqResults').appendChild(el('p', active ? '正在腾讯频道内检索相关帖子，不读取评论。' : r.status === 'failed' ? '检索未成功，请查看上方原因；这不表示没有相关帖子。' : '腾讯当前返回范围内暂无相关帖子；不代表全部历史没有相关内容。'));
            }
            var pages = Math.max(1, Math.ceil(data.items.total / data.items.page_size));
            renderPager(pages, data.items.total);
            if (active) timer = setTimeout(function () { loadRun().catch(error); }, 3000);
        });
    }
    $('qqForm').addEventListener('submit', function (event) {
        event.preventDefault(); if (loading) return;
        if (!updateDateState()) { $('qqForm').reportValidity(); return; }
        if (searchBusy || !$('qqForm').reportValidity()) return;
        if (!$('qqChannel').value) { error(new Error('请先在信源管理中添加并启用 QQ 频道')); return; }
        closeReview();
        $('qqProgress').hidden = true;
        loading = true; busy(true);
        api('/api/collect/qq/runs', {channel:$('qqChannel').value.trim(), keywords:$('qqKeywords').value.trim(),
            start_date:$('qqStartDate').value, end_date:$('qqEndDate').value,
            max_posts:Number($('qqMaxPosts').value), max_comments:80,
            max_scrolls:Number($('qqMaxScrolls').value)}).then(function (data) {
                runId = data.run.id; page = 1; return loadHistory(false);
            }).catch(function (e) { error(e); busy(false); }).finally(function () { loading = false; updateDateState(); });
    });
    $('qqStopBtn').addEventListener('click', function () {
        if (runId) api('/api/collect/qq/runs/' + runId, {action:'stop'}).then(loadRun).catch(error);
    });
    $('qqHistory').addEventListener('change', function () { closeReview();runId = Number(this.value); page = 1; loadRun().catch(error); });
    $('qqReviewFilter').addEventListener('change', function () { closeReview();page = 1; loadRun().catch(error); });
    $('qqRefreshBtn').addEventListener('click', function () { loadHistory(false).catch(error); });
    $('qqReviewClose').addEventListener('click',closeReview);
    $('qqReviewDialog').addEventListener('close',function(){
        if (!this.open) { clearTimeout(commentTimer); openReview=null; }
    });
    $('qqConnectBtn').addEventListener('click',function(){
        $('qqConnectBtn').disabled=true;
        api('/api/collect/qq/connection',{channel:$('qqChannel').value.trim()}).then(loadConnection).catch(function(e){$('qqConnectionStatus').textContent=e.message;$('qqConnectBtn').disabled=false;});
    });
    window.addEventListener('pagehide', function () { clearTimeout(timer);clearTimeout(commentTimer);clearTimeout(connectionTimer); });
    ['qqStartDate', 'qqEndDate'].forEach(function (id) {
        ['input', 'change'].forEach(function (event) { $(id).addEventListener(event, updateDateState); });
    });
    document.querySelectorAll('[data-qq-days]').forEach(function (button) {
        button.addEventListener('click', function () { chooseDateRange(Number(button.dataset.qqDays)); });
    });
    updateDateState();
    loadChannelSources().catch(function(e){$('qqChannel').replaceChildren(el('option','频道加载失败，请刷新重试'));error(e);});
    window.addEventListener('focus',function(){loadChannelSources().catch(error);});
    loadConnection().catch(error);
    loadHistory(true).catch(error);
})();
