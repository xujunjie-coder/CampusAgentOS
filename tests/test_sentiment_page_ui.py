"""Actual opinion UI + ECharts; mocked WS/API, no analysis calls or business writes."""
import asyncio
import copy
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/sentiment-page-ui'


def reviews():
    titles = ['公共设施安全线索', '服务反馈与改进建议', '校园活动安排', '内容分析未完成', '课程与学习交流']
    reasons = ['示例内容涉及设施隐患，建议结合原文核验。', '存在具体反馈，需核实背景与影响范围。',
               '内容为日常资讯，未发现明确风险依据。', '分析请求失败；该条目尚无有效结论。', '内容为日常学习交流。']
    return [dict(id=i+1, title='【演示】' + title, level=['high', 'watch', 'normal', 'error', 'normal'][i],
                 source_name='校园资讯' if i == 2 else 'QQ频道 · 校园交流', url='https://example.com/' + str(i),
                 reviewed_at='2026-12-03 10:' + str(50-i*5), reason=reasons[i], evidence='这是用于测试展开的示例原文。')
            for i, title in enumerate(titles)]


async def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    rows = reviews()
    qq = {'total': 120, 'pending': 8, 'error': 2}
    def html(initial):
        return Loader(str(ROOT / 'app/templates')).load('admin/sentiment.html').generate(
            reviews=initial, qq_status=qq, title='智能舆情', username='preview', role='admin',
            site_name='西华师大 · 智慧校园', site_logo='', site_favicon='', active_nav='/admin/sentiment',
            nav=[], page_name='智能舆情', static_url=lambda p: '/static/' + p,
            _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'))
    trend = dict(dates=[f'2026-11-{i+24:02}' for i in range(7)], series=[dict(key=key, label=label, data=[i+1]*7)
                 for i, (key, label) in enumerate([('high', '高风险'), ('watch', '关注'), ('normal', '常规'), ('error', '待重试')])])
    trend_fail, empty_trend, initial_empty = False, False, False
    post_mode, post_hold, posts = 'success', None, []
    post_started = asyncio.Event()
    async def route(r):
        path = urlsplit(r.request.url).path
        if path == '/admin/sentiment' and r.request.method == 'GET':
            return await r.fulfill(body=html([] if initial_empty else rows), content_type='text/html; charset=utf-8')
        if path.startswith('/static/'):
            file = ROOT / 'app' / path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if path == '/api/stats/snapshot':
            if trend_fail:
                return await r.fulfill(status=503, json={'ok': False, 'error': 'temporary'})
            return await r.fulfill(json={'ok': True, 'snapshot': {'generated_at': '2026-12-03 10:55:00',
                'by_risk': [{'level': 'high', 'count': 500}], 'risk_trend': {'dates': [], 'series': []} if empty_trend else trend}})
        if path == '/admin/sentiment':
            posts.append(json.loads(r.request.post_data or '{}'))
            post_started.set()
            if post_hold:
                await post_hold.wait()
            if post_mode == 'failure':
                return await r.fulfill(status=503, json={'ok': False, 'error': '<script>失败</script>'})
            return await r.fulfill(json={'ok': True, 'busy': post_mode == 'busy', 'qq_status': qq,
                'result': None if post_mode == 'busy' else {'processed': 0 if post_mode == 'empty' else 3, 'failed': 1 if post_mode == 'partial' else 0}})
        return await r.fulfill(json={'ok': True})

    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport={'width': 1440, 'height': 1050}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script("""window.sockets=[];window.WebSocket=class {
          static OPEN=1;constructor(url){this.url=url;this.readyState=0;window.sockets.push(this);}
          close(){this.readyState=3;this.closed=true;if(this.onclose)this.onclose();}
        };
        window.beeps=0;window.AudioContext=class {createOscillator(){return {frequency:{value:0},connect(){},start(){window.beeps++;},stop(){}};}
          createGain(){return {gain:{value:0},connect(){}};}close(){}};
        window.notifications=[];window.notifyPermission='default';
        window.Notification=class {static get permission(){return window.notifyPermission;}
          static requestPermission(){return Promise.resolve('denied');}
          constructor(title,options){window.notifications.push({title,options});}};""")
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/sentiment')
        await expect(page.locator('[data-count=all]')).to_have_text('5')
        await expect(page.locator('[data-count=high]')).to_have_text('1')
        await expect(page.locator('#trendStatus')).to_contain_text('数据更新')
        await expect(page.locator('#riskStream .sentiment-row')).to_have_count(5)
        # Snapshot's cumulative 500 high-risk count must never overwrite list counts.
        await expect(page.locator('[data-count=high]')).to_have_text('1')
        await page.screenshot(path=str(OUTPUT / 'desktop.png'), full_page=True, animations='disabled')
        detail = page.locator('[data-id="1"] .sentiment-detail')
        await detail.locator('summary').click()
        await expect(detail.locator('blockquote')).to_be_visible()
        await page.screenshot(path=str(OUTPUT / 'expanded.png'), full_page=True, animations='disabled')
        async def push(data):
            await page.evaluate('(p)=>{let s=sockets.at(-1);s.readyState=1;s.onmessage({data:JSON.stringify(p)});}', {'reviews': data, 'qq_status': qq})
        await page.evaluate('sockets.at(-1).onopen()')
        await expect(page.locator('#wsText')).to_have_text('已连接，等待数据')
        await push(rows)
        await expect(page.locator('#wsText')).to_have_text('实时连接正常')
        await expect(detail).to_have_attribute('open', '')
        await page.locator('#sourceFilter').select_option('qq')
        await expect(page.locator('[data-count=all]')).to_have_text('4')
        await page.locator('[data-level="watch"]').filter(has=page.locator('b')).click()
        await expect(page.locator('#riskStream .sentiment-row')).to_have_count(1)
        await expect(page.locator('[data-count=normal]')).to_have_text('1')
        await page.locator('#levelFilter button').first.click()
        await expect(detail).to_have_attribute('open', '')
        # Replacing a socket must not let its close/message schedule another connection or overwrite rows.
        await page.evaluate('sockets.at(-1).onerror()')
        await page.locator('#btnReload').click()
        assert await page.evaluate('sockets.length === 2 && sockets[0].closed')
        await expect(page.locator('#wsText')).to_have_text('连接中')
        await page.evaluate('sockets[0].onmessage({data:JSON.stringify({reviews:[]})})')
        await expect(page.locator('[data-count=all]')).to_have_text('4')
        await push(rows)
        await page.evaluate('sockets.at(-1).onmessage({data:"invalid"})')
        await expect(page.locator('#wsText')).to_contain_text('推送数据无效')
        await push(rows)
        # Default analysis scope must remain {} even while viewing only QQ.
        post_hold = asyncio.Event()
        await page.locator('#btnReview').click()
        await post_started.wait()
        await expect(page.locator('#btnReview')).to_be_disabled()
        await expect(page.locator('#btnReviewQQ')).to_be_disabled()
        assert posts[-1] == {}
        await expect(page.locator('#analysisStatus')).to_contain_text('待处理采集条目')
        post_hold.set()
        await expect(page.locator('#analysisStatus')).to_contain_text('本次处理 3 条，0 条待重试')
        await expect(page.locator('#btnReview')).to_be_enabled()
        post_hold = None
        for mode, text in [('partial', '1 条待重试'), ('busy', '已有分析正在运行'), ('empty', '暂无可分析条目'), ('failure', '分析请求失败')]:
            post_mode = mode
            await page.locator('#analysisMenu summary').click()
            await page.locator('#btnReviewQQ').click()
            await expect(page.locator('#analysisStatus')).to_contain_text(text)
            await expect(page.locator('#btnReview')).to_be_enabled()
            assert posts[-1] == {'action': 'qq'}
        assert await page.locator('#analysisStatus script').count() == 0
        await page.locator('#reminderMenu summary').click()
        await page.locator('#soundToggle').click()
        await expect(page.locator('#soundToggle')).to_have_attribute('aria-pressed', 'true')
        assert await page.evaluate("localStorage.getItem('ck_sentiment_sound') === '1' && beeps === 1")
        await page.locator('#notifyToggle').click()
        await expect(page.locator('#notifyStatus')).to_contain_text('未授权')
        await expect(page.locator('#notifyToggle')).to_have_attribute('aria-pressed', 'false')
        await page.evaluate("notifyPermission='granted'")
        await page.locator('#notifyToggle').click()
        await expect(page.locator('#notifyToggle')).to_have_attribute('aria-pressed', 'true')
        new_rows = copy.deepcopy(rows)
        new_rows[0].update(id=20, title='<img src=x onerror=alert(1)>', url='javascript:alert(1)', reason='<script>text</script>')
        await push(new_rows)
        await expect(page.locator('[data-id="20"] h3')).to_have_text('<img src=x onerror=alert(1)>')
        assert await page.locator('[data-id="20"] img,[data-id="20"] script,[data-id="20"] a').count() == 0
        assert await page.evaluate('notifications.length') == 1
        await push(new_rows)
        assert await page.evaluate('notifications.length') == 1
        await page.keyboard.press('Escape')
        await expect(page.locator('#reminderMenu')).not_to_have_attribute('open', '')
        await page.locator('#sourceFilter').select_option('all')
        await push(rows)
        # Trend errors preserve valid data and offer an explicit retry.
        trend_fail = True
        await push(rows)
        await expect(page.locator('#trendStatus')).to_contain_text('保留上次数据')
        await expect(page.locator('#btnTrendRetry')).to_be_visible()
        trend_fail = False
        await page.locator('#btnTrendRetry').click()
        await expect(page.locator('#trendStatus')).to_contain_text('数据更新')
        await page.locator('.layui-layer-msg').wait_for(state='hidden')
        await page.screenshot(path=str(OUTPUT / 'failure-desktop.png'), full_page=True, animations='disabled')
        post_mode = 'success'
        await page.locator('#btnReview').click()
        await expect(page.locator('#analysisStatus')).to_contain_text('本次处理 3 条，0 条待重试')
        await expect(page.locator('#btnReview')).to_be_enabled()
        for width in (390, 320):
            await page.set_viewport_size({'width': width, 'height': 900})
            await page.locator('#analysisMenu summary').click()
            bounds = await page.locator('#analysisMenu .sentiment-menu-body').bounding_box()
            assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            await page.keyboard.press('Escape')
            await page.locator('#reminderMenu summary').click()
            bounds = await page.locator('#reminderMenu .sentiment-menu-body').bounding_box()
            assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            await page.keyboard.press('Escape')
            await page.screenshot(path=str(OUTPUT / f'mobile-{width}.png'), full_page=True, animations='disabled')
        await push([])
        await expect(page.locator('#riskStream')).to_contain_text('暂无分析记录')
        await expect(page.locator('[data-count=all]')).to_have_text('0')
        initial_empty, empty_trend = True, True
        await page.reload()
        await expect(page.locator('[data-count=high]')).to_have_text('0')
        await expect(page.locator('#chartRiskTrend .ck-empty')).to_contain_text('暂无分析记录')
        await page.screenshot(path=str(OUTPUT / 'empty-mobile.png'), full_page=True, animations='disabled')
        assert not errors, errors
        await browser.close()
    print('Sentiment UI passed: list/count scopes, preserved details, WS races, analysis states, notifications, safe links, trend errors and mobile.')


if __name__ == '__main__':
    asyncio.run(main())
