"""Browser regression for compact classic-admin employee cards and their actions."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

from playwright.async_api import async_playwright
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "outputs/employee-list-ui"


async def main():
    names = ["西华师大小助手", "旅行规划师", "西华师范大学文案生成助手", "新闻检索助手", "就业顾问", "心理健康助手"]
    descriptions = ["校园综合助手", "提供行程规划、预算与出行建议", "校园问答与文案写作", "按关键词检索公开新闻与来源", "提供就业指导与求职建议", "提供心理健康支持与倾听"]
    icons = ["fa-user-tie", "fa-robot", "fa-pen-fancy", "fa-briefcase", "fa-briefcase", "fa-heart"]
    rows = [{"id": n + 1, "name": name, "description": descriptions[n], "avatar": "fas " + icons[n],
             "enabled": 1, "is_default": int(n == 0), "tools": ["task"] if n < 4 else [],
             "rag_kb_ids": ["1"] if n in (0, 1, 2, 4) else [], "link_files": [],
             "workspace_path": "workspace", "instructions_preview": "hidden-search-marker", "instructions": "角色规则"}
            for n, name in enumerate(names)]
    html = Loader(str(ROOT / "app/templates")).load("admin/employees.html").generate(
        title="数字员工", username="preview", role="admin", site_name="西华师大 · 智慧校园",
        site_favicon="", site_logo="", active_nav="/admin/employees", nav=[], page_name="数字员工",
        employee_page_size=12, json_encode=json.dumps, tool_options=[], knowledge_options=[],
        static_url=lambda path: "/static/" + path,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'),
    )
    calls = []
    fail_list = fail_toggle = False

    async def route(request_route):
        nonlocal fail_list, fail_toggle
        request = request_route.request
        url = urlsplit(request.url)
        if url.path == "/admin/employees":
            return await request_route.fulfill(body=html, content_type="text/html; charset=utf-8")
        if url.path.startswith("/static/"):
            file = ROOT / "app" / url.path.lstrip("/")
            return await request_route.fulfill(path=str(file)) if file.is_file() else await request_route.abort()
        calls.append((request.method, url.path, parse_qs(url.query)))
        if url.path == "/api/admin/employees":
            if fail_list:
                fail_list = False
                return await request_route.fulfill(json={"ok": False, "error": "列表加载失败"})
            query = parse_qs(url.query)
            keyword = query.get("keyword", [""])[0]
            status = query.get("status", [""])[0]
            selected = [r for r in rows if (not keyword or keyword in (r["name"] + r["description"] + r["instructions_preview"]))
                        and (not status or bool(r["enabled"]) == (status == "on"))]
            start = (int(query.get("page", [1])[0]) - 1) * 12
            return await request_route.fulfill(json={"ok": True, "list": selected[start:start + 12], "total": len(selected)})
        if url.path.startswith("/api/admin/employees/"):
            employee_id = int(url.path.split("/")[4])
            row = next(r for r in rows if r["id"] == employee_id)
            if url.path.endswith("/toggle"):
                if fail_toggle:
                    fail_toggle = False
                    return await request_route.fulfill(json={"ok": False, "error": "启停失败"})
                row["enabled"] = request.post_data_json["enabled"]
            elif url.path.endswith("/default"):
                for r in rows:
                    r["is_default"] = int(r["id"] == employee_id)
            elif request.method == "DELETE":
                rows.remove(row)
            else:
                return await request_route.fulfill(json={"ok": True, "row": row, "instructions": row["instructions"]})
        await request_route.fulfill(json={"ok": True})

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge")
        page = await browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.route("**/*", route)
        await page.goto("http://campus.test/admin/employees")
        await page.locator('.emp-card[data-id="6"]').wait_for()
        assert await page.locator(".emp-instr-preview, .emp-meta-row, .emp-badges").count() == 0
        assert await page.locator('.emp-grid').evaluate("el => getComputedStyle(el).gridTemplateColumns.split(' ').length") == 3
        await page.screenshot(path=str(OUTPUT / "desktop.png"), full_page=True, animations="disabled")

        first = page.locator('.emp-card[data-id="1"]')
        second = page.locator('.emp-card[data-id="2"]')
        await first.locator('.emp-more summary').press('Enter')
        assert await first.locator('[data-act="default"]').count() == 0
        await second.locator('.emp-more summary').click()
        assert await first.locator('.emp-more').get_attribute('open') is None
        await second.locator('.emp-more summary').press('Escape')
        assert await second.locator('.emp-more').get_attribute('open') is None
        await second.locator('.emp-more summary').click()
        await second.locator('[data-act="default"]').click()
        await page.locator('.layui-layer-dialog .layui-layer-btn0').click()
        await second.locator('.emp-default-label').wait_for()

        await second.locator('.layui-form-switch').click()
        await second.locator('input:not(:checked)').wait_for(state='attached')
        await page.wait_for_function("document.querySelector('.emp-card[data-id=\"2\"]').classList.contains('is-disabled')")
        fail_toggle = True
        await second.locator('.layui-form-switch').click()
        await page.get_by_text('启停失败', exact=True).wait_for()
        await page.wait_for_function("document.querySelector('.emp-card[data-id=\"2\"]').classList.contains('is-disabled')")

        await page.locator('#empKeyword').fill('hidden-search-marker')
        await page.locator('#empKeyword').press('Enter')
        await page.wait_for_function("document.querySelector('#empGrid').getAttribute('aria-busy') === 'false'")
        assert await page.locator('.emp-card').count() == 6
        await page.locator('#empKeyword').fill('无匹配')
        await page.locator('#empSearch').click()
        await page.locator('[data-act="reset-search"]').click()
        await page.locator('.emp-card[data-id="6"]').wait_for()
        await page.locator('.emp-status-filter .layui-select-title').click()
        await page.locator('.emp-status-filter dd[lay-value="off"]').click()
        await page.wait_for_function("document.querySelectorAll('.emp-card').length === 1")
        assert await page.locator('.emp-card').get_attribute('data-id') == '2'
        await page.locator('#empReset').click()
        await page.locator('.emp-card[data-id="6"]').wait_for()
        await first.locator('[data-act="edit"]').click()
        await page.locator('#empInstr-text').wait_for()
        await page.locator('.emp-config-layer .layui-layer-btn1').click()
        await page.locator('#empAdd').click()
        assert await page.locator('[name="name"]').input_value() == ''
        await page.locator('.emp-config-layer .layui-layer-btn1').click()

        await page.evaluate("layui.layer.closeAll('msg')")
        for width in (390, 320):
            await page.set_viewport_size({"width": width, "height": 844})
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            await page.screenshot(path=str(OUTPUT / f'mobile-{width}.png'), full_page=True, animations='disabled')
        await page.set_viewport_size({"width": 1440, "height": 1000})
        # Move to page two, then delete its last row and confirm return to page one.
        for n in range(7, 14):
            rows.append({**rows[0], 'id': n, 'name': f'分页员工{n}', 'is_default': 0})
        await page.locator('#empReset').click()
        await page.locator('#empPager a[data-page="2"]').first.click()
        await page.locator('.emp-card[data-id="13"]').wait_for()
        await page.locator('.emp-card[data-id="13"] .emp-more summary').click()
        await page.locator('.emp-card[data-id="13"] [data-act="del"]').click()
        await page.locator('.layui-layer-dialog .layui-layer-btn0').click()
        await page.locator('.emp-card[data-id="1"]').wait_for()
        assert not any(r['id'] == 13 for r in rows)
        fail_list = True
        await page.locator('#empReset').click()
        await page.locator('[data-act="retry"]').click()
        await page.locator('.emp-card[data-id="1"]').wait_for()
        rows.clear()
        await page.locator('#empReset').click()
        await page.locator('[data-act="add"]').wait_for()
        assert await page.locator('.emp-list-pager').is_hidden()
        assert not errors, errors
        await browser.close()
    print('PASS: compact cards, classic theme, keyboard menus/default/delete, toggle rollback, search/status/reset, config/add, pagination correction, retry/empty, 390/320px layout')


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
