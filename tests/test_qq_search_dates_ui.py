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
    review_posts = []
    review_jobs = {1: 'running', 2: 'failed'}
    image_requested = asyncio.Event()
    release_image = asyncio.Event()
    pending_read = None

    async def route(r):
        nonlocal fail_next, active
        path = urlsplit(r.request.url).path
        if path == '/collect/qq':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if path == '/review-image.png':
            image_requested.set()
            await release_image.wait()
            return await r.fulfill(content_type='image/png', path=str(OUTPUT / 'desktop-empty.png'))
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
                        items=dict(page=1, total=len(review_posts), page_size=20, list=review_posts))
        elif path.endswith('/comments'):
            item_id = int(path.split('/')[-2])
            if r.request.method == 'POST':
                return await r.fulfill(json=dict(ok=True))
            status = review_jobs[item_id]
            if pending_read is not None and item_id == 1:
                pending_read[0].set()
                await pending_read[1].wait()
            comment = dict(id=item_id + 100, external_id=f'c_{item_id}', kind='comment', content=f'帖子 {item_id} 的评论')
            rows = [comment]
            if status == 'finished' and item_id == 1:
                rows.append(dict(id=201, external_id='reply-1', parent_id='c_1', kind='reply', content='采集结束才返回的回复'))
            data = dict(ok=True, job=dict(status=status, message='模拟读取失败' if status == 'failed' else '',
                                          progress=dict(expected_comments=2 if item_id == 1 else 1, scanned_comments=len(rows))),
                        post_content=f'帖子 {item_id} 的完整正文', post_is_excerpt=False,
                        post_images=['https://campus.test/review-image.png'] if item_id == 1 else [],
                        items=dict(page=1, total=len(rows), page_size=300, list=rows))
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

        review_posts.extend(dict(id=i, kind='post', content=f'示例帖子 {i}', matched=[], review_status='pending',
                                 url=f'https://pd.qq.com/g/CWNUpindao/post/B_{i}') for i in (1, 2))
        await page.set_viewport_size(dict(width=1600, height=1000))
        await page.reload()
        details = page.get_by_role('button', name='查看帖子与评论 →')
        dialog = page.get_by_role('dialog', name='帖子详情')
        close = dialog.get_by_role('button', name='关闭帖子详情')
        loading = dialog.get_by_role('status')
        thread = dialog.locator('.qq-thread')
        await page.emulate_media(reduced_motion='no-preference')
        async with page.expect_response(lambda r: '/items/1/comments?page=1' in r.url) as running:
            await details.nth(0).click()
        assert (await (await running.value).json())['job']['status'] == 'running'
        await expect(loading).to_have_text('正在加载帖子和评论…')
        await expect(loading.locator('.qq-search-spinner')).to_have_css('animation-name', 'qqSearchSpin')
        await expect(thread).to_have_count(0)
        assert not image_requested.is_set(), 'unfinished responses must not render or download images'
        review_jobs[1] = 'finished'
        await asyncio.wait_for(image_requested.wait(), timeout=5)
        await expect(loading).to_be_visible()
        await expect(thread).to_have_count(0)
        release_image.set()
        await expect(loading).to_have_count(0)
        await expect(thread.locator('.qq-thread-body')).to_have_text('帖子 1 的完整正文')
        await expect(thread.get_by_text('采集结束才返回的回复')).to_be_visible()
        assert await thread.get_by_role('img').evaluate('(image) => image.complete && image.naturalWidth > 0')
        await close.click()

        await details.nth(1).click()
        await expect(dialog.get_by_role('alert')).to_have_text('模拟读取失败')
        await expect(thread).to_have_count(0)
        review_jobs[2] = 'finished'
        await dialog.get_by_role('button', name='重试读取本帖评论').click()
        await expect(thread.locator('.qq-thread-body')).to_have_text('帖子 2 的完整正文')
        await close.click()

        pending_read = (asyncio.Event(), asyncio.Event())
        await details.nth(0).click()
        await asyncio.wait_for(pending_read[0].wait(), timeout=5)
        await page.keyboard.press('Escape')
        await expect(dialog).to_be_hidden()
        await details.nth(1).click()
        async with page.expect_response(lambda r: '/items/1/comments?page=1' in r.url):
            pending_read[1].set()
        pending_read = None
        await expect(thread.locator('.qq-thread-body')).to_have_text('帖子 2 的完整正文')
        await close.click()

        for item_id in (1, 2, 1, 2):
            await details.nth(item_id - 1).click()
            await expect(dialog.get_by_role('region', name='帖子评论')).to_be_visible()
            await expect(dialog.get_by_text(f'帖子 {item_id} 的评论')).to_be_visible()
            await close.click()
            await expect(dialog).to_be_hidden()
        assert not errors, errors
        await browser.close()
    print('PASS: date validation, responsive layouts, review loading, image readiness, retry and reopening posts')


if __name__ == '__main__':
    asyncio.run(main())
