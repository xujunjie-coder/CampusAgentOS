"""Real tool page assets with mocked snapshots: filters, disclosures and honest refresh."""
import ast
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/tools-page-ui'


async def main():
    module = ast.parse((ROOT / 'app/controllers/console.py').read_text(encoding='utf-8'))
    metadata = ast.literal_eval(next(node.value for node in module.body if isinstance(node, ast.Assign)
                                    and any(isinstance(target, ast.Name) and target.id == 'TOOL_META' for target in node.targets)))
    names = ['西华师大小助手', '旅行规划师', '西华师范大学文案生成助手', '新闻检索助手', '就业顾问', '心理健康助手']
    employees = [{'id': n + 1, 'name': name} for n, name in enumerate(names)]
    bindings = {'weather': [1, 2], 'todo': [1], 'task': [0, 1, 2], 'memory': [0, 1, 2], 'warehouse': [0], 'mcp_search': [0, 2, 3]}
    tools = [{**meta, 'id': key, 'bound': [employees[n] for n in bindings.get(key, [])],
              'bound_count': len(bindings.get(key, []))} for key, meta in metadata.items()]
    payload = {'ok': True, 'tools': tools, 'employees': employees, 'total_tools': len(tools), 'bound_total': 13}
    html = Loader(str(ROOT / 'app/templates')).load('admin/tools.html').generate(
        title='工具链路', username='preview', role='admin', site_name='西华师大 · 智慧校园', site_logo='', site_favicon='',
        active_nav='/admin/tools', nav=[], page_name='工具链路', static_url=lambda path: '/static/' + path,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'),
    )
    fail = False
    hold = None
    requested = asyncio.Event()
    requests = 0

    async def route(request_route):
        nonlocal fail, requests
        path = urlsplit(request_route.request.url).path
        if path == '/admin/tools':
            return await request_route.fulfill(body=html, content_type='text/html; charset=utf-8')
        if path.startswith('/static/'):
            file = ROOT / 'app' / path.lstrip('/')
            return await request_route.fulfill(path=str(file)) if file.is_file() else await request_route.abort()
        if path == '/api/admin/tools':
            requests += 1
            requested.set()
            if hold is not None:
                await hold.wait()
            if fail:
                fail = False
                return await request_route.fulfill(json={'ok': False, 'error': '服务暂不可用 <script>sample</script>'}, status=503)
            return await request_route.fulfill(json=payload)
        await request_route.fulfill(json={'ok': True})

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/tools')
        await expect(page.locator('#toolBody tr')).to_have_count(11)
        await expect(page.locator('#toolSummary')).to_contain_text('13 条绑定关系')
        assert await page.locator('.ck-kpi').count() == 0
        assert await page.locator('.tools-config-link').get_attribute('href') == '/admin/employees'
        await page.screenshot(path=str(OUTPUT / 'desktop.png'), full_page=True, animations='disabled')

        await page.locator('button[data-tool="task"][data-view="employees"]').click()
        dialog = page.locator('.tool-details-dialog')
        await expect(dialog.locator('li')).to_have_count(3)
        await expect(dialog).to_contain_text(names[2])
        await page.screenshot(path=str(OUTPUT / 'employees.png'), full_page=True, animations='disabled')
        await dialog.locator('.layui-layer-btn0').press('Escape')
        assert not errors, errors
        await dialog.wait_for(state='hidden')
        await page.locator('button[data-tool="campus_knowledge"][data-view="details"]').click()
        await expect(dialog).to_contain_text('campus_knowledge')
        await expect(dialog).to_contain_text('绑定知识文档')
        await page.screenshot(path=str(OUTPUT / 'detail.png'), full_page=True, animations='disabled')
        await dialog.locator('.layui-layer-btn0').click()
        await page.locator('#toolKind').select_option('数据工具')
        await expect(page.locator('#toolBody tr')).to_have_count(2)
        await page.locator('#toolBinding').select_option('unbound')
        await expect(page.locator('#toolBody tr')).to_have_count(1)
        await expect(page.locator('#toolBody')).to_contain_text('校园知识库检索')
        await page.locator('#toolKeyword').fill('campus_knowledge')
        await page.locator('#btnReload').click()
        await expect(page.locator('#toolSummary')).to_contain_text('显示 1 / 11')
        assert await page.locator('#toolKind').input_value() == '数据工具'
        assert await page.locator('#toolBinding').input_value() == 'unbound'
        await page.locator('#toolKeyword').fill('完全不存在的工具')
        await page.locator('[data-reset]').click()
        await expect(page.locator('#toolBody tr')).to_have_count(11)
        await page.locator('#toolKeyword').fill('WeatherTool')
        await expect(page.locator('#toolSummary')).to_contain_text('显示 1 / 11')
        await expect(page.locator('#toolBody')).to_contain_text('天气查询')
        await page.locator('#toolKeyword').fill('')
        await expect(page.locator('#toolBody tr')).to_have_count(11)
        await page.get_by_text('已刷新', exact=True).wait_for(state='hidden')
        requested.clear()
        hold = asyncio.Event()
        fail = True
        await page.locator('#btnReload').click()
        await asyncio.wait_for(requested.wait(), 5)
        assert await page.locator('#btnReload').is_disabled()
        assert '13' not in await page.locator('#toolSummary').inner_text()
        assert await page.get_by_text('已刷新', exact=True).count() == 0
        hold.set()
        await page.locator('[data-retry]').wait_for()
        assert await page.locator('#toolBody script').count() == 0
        await expect(page.locator('#toolSummary')).to_have_text('工具加载失败')
        hold = None
        await page.locator('[data-retry]').click()
        await expect(page.locator('#toolBody tr')).to_have_count(11)

        for width in (390, 320):
            await page.set_viewport_size({'width': width, 'height': 844})
            await page.locator('.tools-table-wrap').evaluate('el => el.scrollLeft = 0')
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert await page.locator('.tools-table-wrap').evaluate('el => el.scrollWidth > el.clientWidth')
            await page.screenshot(path=str(OUTPUT / f'mobile-{width}.png'), full_page=True, animations='disabled')
            await page.locator('button[data-tool="campus_knowledge"][data-view="details"]').click()
            await expect(dialog).to_contain_text('campus_knowledge')
            bounds = await dialog.bounding_box()
            assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width
            await dialog.locator('.layui-layer-btn0').press('Escape')
        assert requests >= 4 and not errors, errors
        await browser.close()
    print('PASS: 11 tools/counts, combined filters/search, full employee names/details, safe text, honest refresh/failure/retry, binding link, 390/320px layout')


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
