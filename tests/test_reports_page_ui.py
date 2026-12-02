"""Real templates/ECharts, mocked snapshots and SSE; never touches business data."""
import asyncio
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit, parse_qs

from PIL import Image
from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/reports-page-ui'


def snapshot(days=14):
    levels = [('high', '高风险', 12), ('watch', '关注', 48), ('normal', '常规', 1100), ('error', '待重试', 20)]
    return dict(days=days, generated_at='2026-12-02 15:00:00',
                overview=dict(collect_total=12860, collect_today=246, warehouse={'done': 8650, 'failed': 3},
                              token={'call_count': 3240, 'token_total': 1860000}, active_sessions=28, users=156,
                              risk={'counts': {key: count for key, _, count in levels}}),
                trend=[dict(date=f'2026-11-{i+1:02}', collect=110 + i * 11 + i % 3 * 20, messages=60 + i*5, tokens=500 + i*30) for i in range(days)],
                by_risk=[dict(level=key, label=label, count=count) for key, label, count in levels],
                by_source=[dict(source_name=name, count=800-i*100) for i, name in enumerate(['学校官网', '教务处', '学生工作部', '图书馆', '校园资讯'])],
                keywords=[dict(keyword=name, count=200-i*9) for i, name in enumerate(['校园', '教学', '招生', '就业', '科研', '活动', '课程', '奖学金', '图书馆', '考试', '选课', '通知', '服务', '讲座', '文化', '青年'])],
                risk_trend=dict(dates=[f'2026-11-{i+21}' for i in range(7)], series=[dict(key=key, label=label, data=[i+1]*7) for i, (key, label, _) in enumerate(levels)]),
                recent_items=[dict(title='关于开展校园教学与服务工作的通知 ' + str(i), source_name='学校官网', collected_at='2026-12-02 14:30:00', url='https://example.com/news/' + str(i)) for i in range(10)])


async def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    html = Loader(str(ROOT / 'app/templates')).load('admin/reports.html').generate(
        title='统计报表', username='preview', role='admin', site_name='西华师大 · 智慧校园', site_logo='', site_favicon='',
        active_nav='/admin/reports', nav=[], page_name='统计报表', static_url=lambda p: '/static/' + p,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'))
    fail, empty, hold = False, False, None
    started = asyncio.Event()

    async def route(r):
        path = urlsplit(r.request.url).path
        if path == '/admin/reports':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if path.startswith('/static/'):
            file = ROOT / 'app' / path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if path == '/api/stats/snapshot':
            days = int(parse_qs(urlsplit(r.request.url).query)['days'][0])
            current_fail, current_empty, current_hold = fail, empty, hold
            started.set()
            if current_hold:
                await current_hold.wait()
            if current_fail:
                return await r.fulfill(status=503, json={'ok': False, 'error': '服务暂不可用 <script>test</script>'})
            data = snapshot(days)
            if current_empty:
                data.update(trend=[], by_source=[], by_risk=[], keywords=[], recent_items=[], risk_trend={'dates': [], 'series': []})
                data['overview'] = {}
            data['recent_items'] = data['recent_items'][:9] + ([dict(title='<script>unsafe</script>', url='javascript:alert(1)')] if not current_empty else [])
            return await r.fulfill(json={'ok': True, 'snapshot': data})
        return await r.fulfill(json={'ok': True})

    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport={'width': 1440, 'height': 1050}, reduced_motion='reduce', accept_downloads=True)
        errors, downloads = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('download', lambda download: downloads.append(download))
        await page.add_init_script("""window.streams=[];window.EventSource=class {
          constructor(url){this.url=url;this.handlers={};window.streams.push(this);}
          addEventListener(name,fn){this.handlers[name]=fn;} close(){this.closed=true;}
        };""")
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/reports')
        await expect(page.locator('#kpiActive')).to_contain_text('28')
        await expect(page.locator('#latestBody tr')).to_have_count(10)
        assert await page.locator('#latestBody a').count() == 9
        assert await page.evaluate("echarts.getInstanceByDom(document.querySelector('#chartSource')) === undefined")
        async def option(name):
            return await page.evaluate('(name)=>echarts.getInstanceByDom(document.getElementById(name)).getOption()', name)
        chart = await option('chartTrend')
        assert len(chart['series']) == len(chart['yAxis']) == 1
        await page.screenshot(path=str(OUTPUT / 'overview-desktop.png'), full_page=True, animations='disabled')
        await page.locator('[data-key=tokens]').check()
        chart = await option('chartTrend')
        assert len(chart['series']) == len(chart['yAxis']) == 2
        await page.locator('[data-key=collect]').uncheck()
        assert (await option('chartTrend'))['series'][0]['name'].startswith('模型')
        await page.locator('[data-key=tokens]').uncheck()
        await expect(page.locator('#chartTrend .ck-empty')).to_be_visible()
        await page.locator('[data-key=collect]').check()
        await page.locator('#tab-overview').press('ArrowRight')
        await expect(page.locator('#tab-collection')).to_be_focused()
        await expect(page.locator('#rangeSeg')).to_be_hidden()
        assert (await option('chartSource'))['series'][0]['type'] == 'bar'
        assert len((await option('chartKeywords'))['series'][0]['data']) == 16
        await page.screenshot(path=str(OUTPUT / 'collection-desktop.png'), full_page=True, animations='disabled')
        await page.locator('[data-type=pie]').click()
        assert (await option('chartSource'))['series'][0]['type'] == 'pie'
        await page.locator('#tab-risk').click()
        assert len((await option('chartRisk'))['series'][0]['data']) == 4
        assert len((await option('chartRiskTrend'))['xAxis'][0]['data']) == 7
        await page.screenshot(path=str(OUTPUT / 'risk-desktop.png'), full_page=True, animations='disabled')
        # Hidden tabs must produce five full-sized files without switching the active tab.
        await page.locator('#exportMenu summary').click()
        await page.locator('#btnExportAll').click()
        for _ in range(100):
            if len(downloads) == 5:
                break
            await asyncio.sleep(.05)
        assert len(downloads) == 5
        for download in downloads:
            path = OUTPUT / download.suggested_filename
            await download.save_as(path)
            assert Image.open(path).size == (1920, 1080)
        names = [d.suggested_filename for d in downloads]
        assert any('近14日' in n for n in names) and any('近7日' in n for n in names)
        assert sum('累计' in n for n in names) == 3
        await expect(page.locator('#panel-risk')).to_be_visible()
        # Honest refresh: failure keeps the last successful timestamp, no fabricated success.
        fail = True
        await page.locator('#btnRefresh').click()
        await expect(page.locator('#reportError')).to_contain_text('刷新失败')
        await expect(page.locator('#genTime')).to_have_text('2026-12-02 15:00:00')
        assert await page.locator('#reportError script').count() == 0
        fail = False
        await page.locator('#btnRefresh').click()
        await expect(page.locator('#reportError')).to_be_hidden()
        # SSE lifecycle and old HTTP / old stream races.
        await page.locator('#liveSwitch').check()
        await page.evaluate('streams.at(-1).onopen()')
        await expect(page.locator('#liveText')).to_have_text('已连接，等待更新')
        data = snapshot()
        data['generated_at'] = '2026-12-02 15:01:00'
        await page.evaluate('(s)=>streams.at(-1).handlers.snapshot({data:JSON.stringify(s)})', data)
        await expect(page.locator('#liveText')).to_have_text('自动更新中')
        await page.evaluate('streams.at(-1).onerror()')
        await expect(page.locator('#liveText')).to_have_text('连接中断，自动重试')
        await page.locator('#tab-overview').click()
        started.clear()
        hold = asyncio.Event()
        await page.locator('[data-days="30"]').click()
        await started.wait()
        assert await page.evaluate("streams.at(-1).url.includes('days=30') && streams[0].closed")
        data = snapshot(30)
        data['generated_at'] = '2026-12-02 15:02:00'
        await page.evaluate('(s)=>streams.at(-1).handlers.bootstrap({data:JSON.stringify(s)})', data)
        hold.set()
        hold = None
        await expect(page.locator('#genTime')).to_have_text('2026-12-02 15:02:00')
        await page.locator('#liveSwitch').uncheck()
        assert await page.evaluate('streams.at(-1).closed')
        await expect(page.locator('#liveText')).to_have_text('手动刷新')
        await page.get_by_text('已刷新', exact=True).wait_for(state='hidden')
        # Real narrow layouts and empty states.
        for width in (390, 320):
            await page.set_viewport_size({'width': width, 'height': 900})
            await page.screenshot(path=str(OUTPUT / f'overview-{width}.png'), full_page=True, animations='disabled')
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        empty = True
        await page.locator('#btnRefresh').click()
        await expect(page.locator('#latestBody')).to_contain_text('暂无采集记录')
        await expect(page.locator('#chartTrend .ck-empty')).to_be_visible()
        await page.locator('#tab-risk').click()
        await expect(page.locator('#chartRisk .ck-empty')).to_be_visible()
        assert await page.evaluate("echarts.getInstanceByDom(document.querySelector('#chartRisk')) === undefined")
        await page.screenshot(path=str(OUTPUT / 'empty-mobile.png'), full_page=True, animations='disabled')
        assert not errors, errors
        await browser.close()
    print('Reports UI passed: tabs, scopes, legend, 5 PNG exports, refresh/errors, SSE races, empty and mobile.')


if __name__ == '__main__':
    asyncio.run(main())
