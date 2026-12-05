"""Render real archive assets; isolated mock API for read-only UI verification."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit, parse_qs
from tornado.template import Loader
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/archives-page-ui'

async def main():
    samples = ['根据已绑定知识库中的资料，以下是西华师范大学奖学金评定的主要条件与要求。', '请根据已绑定的知识库，介绍奖学金评定的主要条件，并标明资料来源。',
               '我来分派两个独立子任务，分别调研简历准备与面试准备两个方向，最后为你汇总行动清单。', '请使用多智能体协作，为计算机专业大三学生制定求职准备计划。']
    rows = [dict(id=251-i, origin_id=233-i, username='xjj', session_id='1bb147f885f014af864cc166123456789', role='assistant' if i % 2 == 0 else 'user',
                 content=samples[i % 4], is_partial=i == 4, origin_created_at='2026-12-01 16:49:02', archived_at='2026-12-01 17:59:28') for i in range(20)]
    html = Loader(str(ROOT / 'app/templates')).load('admin/archives.html').generate(
        title='会话归档', username='preview', role='admin', site_name='西华师大智慧校园', site_logo='', site_favicon='', active_nav='/admin/archives',
        page_name='会话归档', nav=[], total=191, roles=['user', 'assistant', 'system'], page_size=20, static_url=lambda p:'/static/'+p,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda:b'<input name="_xsrf" value="test" hidden>'))
    calls, errors = [], []
    mode = 'normal'
    pending = None
    async def route(r):
        url = urlsplit(r.request.url)
        if url.path == '/admin/archives':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if url.path.startswith('/static/'):
            file = ROOT / 'app' / url.path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if url.path == '/api/admin/archives':
            q = parse_qs(url.query); calls.append(q)
            if pending: await pending.wait()
            if mode == 'fail': return await r.fulfill(status=503, json={'ok':False})
            data = [row for row in rows if not q.get('role') or row['role'] == q['role'][0]]
            if mode == 'empty': data = []
            return await r.fulfill(json=dict(ok=True, total=191 if data else 0, page_size=20, list=data))
        return await r.fulfill(json={'ok':True})
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport=dict(width=1600, height=1050), reduced_motion='reduce')
        page.on('pageerror', lambda e:errors.append(str(e)))
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/archives')
        await expect(page.locator('.archive-row')).to_have_count(20)
        assert await page.locator('#archiveTotalAll, #archiveFiltered, #arcCount').count() == 0
        await expect(page.locator('.archive-badge')).to_have_text('中断')
        await page.screenshot(path=str(OUTPUT/'desktop.png'), full_page=True)
        await page.locator('#arcPager').scroll_into_view_if_needed()
        await page.screenshot(path=str(OUTPUT/'desktop-pagination.png'), full_page=True)
        await page.locator('#arcUsername').fill(' xjj ')
        await page.locator('#arcSessionId').fill('1bb')
        await page.locator('#arcStart').fill('2026-11-01')
        await page.locator('#arcEnd').fill('2026-12-01')
        await page.locator('#arcKeyword').fill('奖学金')
        await page.locator('#arcKeyword').press('Enter')
        await expect(page.locator('.archive-row')).to_have_count(20)
        assert calls[-1] == dict(page=['1'], username=['xjj'], session_id=['1bb'], start_at=['2026-11-01 00:00:00'], end_at=['2026-12-01 23:59:59'], keyword=['奖学金'])
        await page.locator('#arcPager a[data-page="2"]').first.click()
        await expect(page.locator('#arcPager .layui-laypage-curr em').last).to_have_text('2')
        assert calls[-1]['page'] == ['2']
        await page.locator('#arcRole').select_option('user')
        await expect(page.locator('.archive-row')).to_have_count(10)
        assert calls[-1]['page'] == ['1']
        await page.locator('#arcReset').click()
        await expect(page.locator('.archive-row')).to_have_count(20)
        assert calls[-1] == {'page':['1']}
        count = len(calls)
        await page.locator('#arcStart').fill('2026-12-02')
        await page.locator('#arcEnd').fill('2026-12-01')
        await page.locator('#arcSearch').click()
        await expect(page.locator('#arcFilterError')).to_be_visible()
        assert len(calls) == count
        await page.locator('#arcReset').click()
        await expect(page.locator('.archive-row')).to_have_count(20)
        rows[0]['content'] = '<img src=x onerror="window.arcInjected=true">\n完整消息结尾 & 详情'
        await page.locator('#arcSearch').click()
        await expect(page.locator('.arc-summary').first).to_contain_text('完整消息结尾')
        trigger = page.locator('.arc-view').first
        await trigger.click()
        dialog = page.locator('.archive-details-dialog')
        await expect(dialog).to_be_visible()
        await expect(dialog.locator('pre')).to_have_text(rows[0]['content'])
        assert await dialog.locator('img').count() == 0
        assert not await page.evaluate('window.arcInjected || false')
        await expect(dialog).to_contain_text(rows[0]['session_id'])
        await page.screenshot(path=str(OUTPUT/'details.png'), full_page=True)
        await page.keyboard.press('Tab')
        assert await page.evaluate('!!document.activeElement.closest(".archive-details-dialog")')
        await page.keyboard.press('Escape')
        await expect(dialog).to_have_count(0)
        await expect(trigger).to_be_focused()
        mode = 'fail'
        await page.locator('#arcSearch').click()
        await expect(page.locator('.arc-retry')).to_be_visible()
        mode = 'normal'
        await page.locator('.arc-retry').click()
        await expect(page.locator('.archive-row')).to_have_count(20)
        mode = 'empty'
        await page.locator('#arcKeyword').fill('无结果')
        await page.locator('#arcSearch').click()
        await expect(page.locator('#arcBody')).to_contain_text('没有符合条件')
        mode = 'normal'
        pending = asyncio.Event()
        await page.locator('#arcReset').click()
        await expect(page.locator('#arcTableRegion')).to_have_attribute('aria-busy','true')
        pending.set()
        await expect(page.locator('.archive-row')).to_have_count(20)
        pending = None
        for width in (390, 320):
            await page.set_viewport_size(dict(width=width,height=844))
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert await page.locator('.archive-table-wrap').evaluate('el => el.scrollWidth > el.clientWidth')
            await page.screenshot(path=str(OUTPUT/f'mobile-{width}.png'), full_page=True)
            await page.locator('#arcPager').scroll_into_view_if_needed()
            await page.screenshot(path=str(OUTPUT/f'mobile-pagination-{width}.png'), full_page=True)
            await page.locator('.archive-table-wrap').evaluate('el => el.scrollLeft=el.scrollWidth')
            await trigger.click()
            box = await dialog.bounding_box()
            assert box['x'] >= 0 and box['x'] + box['width'] <= width
            await page.keyboard.press('Escape')
        assert not errors, errors
        await browser.close()
    print('PASS archives UI: full page records, combined filters, Enter, role/reset, dates, pagination, safe complete details, keyboard, loading/empty/error/retry, 390/320px; mocked API only')

if __name__ == '__main__':
    OUTPUT.mkdir(parents=True,exist_ok=True)
    asyncio.run(main())
