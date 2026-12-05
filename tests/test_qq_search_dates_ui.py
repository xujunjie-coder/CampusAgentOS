"""Render the real QQ template and JS against isolated APIs; never start QQ searches."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/qq-search-dates-ui'


async def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    html = Loader(str(ROOT / 'app/templates')).load('collect_qq.html').generate(
        title='QQ 频道', username='preview', role='admin', site_name='西华师大·智慧校园',
        site_logo='', site_favicon='', active_nav='/collect/qq', page_name='采集中心',
        nav=[], collect_mode='qq', static_url=lambda path: '/static/' + path,
        json_encode=json.dumps,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'))
    posts, errors = [], []
    fail_next = False
    active = False

    async def route(r):
        nonlocal fail_next, active
        path = urlsplit(r.request.url).path
        if path == '/collect/qq':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if path.startswith('/static/'):
            file = ROOT / 'app' / path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if path == '/api/collect/qq/sources':
            data = dict(ok=True, list=[dict(name='稀饭频道 | 西华师范大学', channel='CWNUpindao')])
        elif path == '/api/collect/qq/connection':
            data = dict(ok=True, connection=dict(status='unknown', message='模拟未连接'))
        elif path == '/api/collect/qq/runs' and r.request.method == 'POST':
            posts.append(r.request.post_data_json)
            if fail_next:
                fail_next = False
                return await r.fulfill(status=503, json=dict(ok=False, error='模拟检索失败'))
            active = True
            data = dict(ok=True, run=dict(id=1))
        elif path == '/api/collect/qq/runs':
            data = dict(ok=True, list=[dict(id=1, channel='CWNUpindao', options=dict(keywords=['校园跑']), status='running')])
        elif path == '/api/collect/qq/runs/1':
            data = dict(ok=True, run=dict(id=1, status='running' if active else 'finished', progress={}, message='模拟任务'),
                        items=dict(page=1, total=0, page_size=20, list=[]))
        else:
            data = dict(ok=True)
        await r.fulfill(json=data)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport=dict(width=1600, height=1000), timezone_id='Asia/Shanghai', reduced_motion='reduce')
        await page.clock.install(time=__import__('datetime').datetime(2026, 12, 4, 12))
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.route('**/*', route)
        await page.goto('http://campus.test/collect/qq')
        start, end, run = (page.locator(s) for s in ['#qqStartDate', '#qqEndDate', '#qqRunBtn'])
        await expect(page.locator('#qqChannel')).to_be_enabled()
        await page.locator('#qqKeywords').fill('校园跑')
        await expect(run).to_be_disabled()
        await expect(page.locator('#qqDateStatus')).to_have_text('请先选择完整日期范围')
        await page.locator('#qqKeywords').press('Enter')
        assert not posts, 'Enter must not bypass required dates'
        await page.screenshot(path=str(OUTPUT / 'desktop-empty.png'), full_page=True)
        await start.fill('2026-12-01')
        await expect(run).to_be_disabled()
        await end.fill('2026-11-30')
        await expect(run).to_be_disabled()
        await expect(page.locator('#qqDateStatus')).to_have_text('结束日期不能早于开始日期')
        await end.fill('2026-12-01')
        await expect(run).to_be_enabled()
        await expect(page.locator('#qqDateStatus')).to_be_hidden()
        await end.fill('')
        await expect(run).to_be_disabled()
        await page.locator('[data-qq-days="7"]').click()
        today = await page.evaluate("new Date().getFullYear() + '-' + String(new Date().getMonth()+1).padStart(2,'0') + '-' + String(new Date().getDate()).padStart(2,'0')")
        await expect(end).to_have_value(today)
        span = await page.evaluate("(new Date(qqEndDate.value+'T12:00:00') - new Date(qqStartDate.value+'T12:00:00')) / 86400000")
        assert span == 6
        await page.locator('[data-qq-days="30"]').click()
        span = await page.evaluate("(new Date(qqEndDate.value+'T12:00:00') - new Date(qqStartDate.value+'T12:00:00')) / 86400000")
        assert span == 29
        await page.screenshot(path=str(OUTPUT / 'desktop-ready.png'), full_page=True)
        # Verify the submission payload and that shortcut/input events cannot unlock an active task.
        await run.click()
        await expect(run).to_have_attribute('aria-busy', 'true')
        assert len(posts) == 1 and posts[0]['start_date'] == await start.input_value()
        assert posts[0]['end_date'] == await end.input_value()
        await page.locator('[data-qq-days="7"]').click()
        await expect(run).to_be_disabled()
        active = False
        await page.locator('#qqRefreshBtn').click()
        await expect(run).to_be_enabled()
        fail_next = True
        await run.click()
        await expect(page.locator('#qqProgress')).to_have_text('模拟检索失败')
        await expect(run).to_be_enabled()
        await expect(run).to_have_attribute('aria-busy', 'false')
        await start.fill('')
        await expect(run).to_be_disabled()
        await page.locator('#qqRefreshBtn').click()
        await expect(run).to_be_disabled()
        for width in [760, 390]:
            await page.set_viewport_size(dict(width=width, height=1000))
            await page.screenshot(path=str(OUTPUT / f'width-{width}.png'), full_page=True)
            for selector in ['#qqStartDate', '#qqEndDate', '#qqRunBtn', '.qq-date-shortcuts', '.qq-advanced-fields']:
                box = await page.locator(selector).bounding_box()
                assert box and box['x'] >= 0 and box['x'] + box['width'] <= width, (selector, box, width)
        assert not errors, errors
        await browser.close()
    print('PASS: date validation, shortcuts, payload, active/failed/finished states, desktop and narrow layouts')


if __name__ == '__main__':
    asyncio.run(main())
