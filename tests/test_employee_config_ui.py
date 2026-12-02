"""Exercise the real classic-admin employee dialog with local assets and mocked CRUD."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "outputs/employee-config-ui"


async def main():
    tools = [("weather", "天气查询", "fa-cloud-sun"), ("todo", "任务清单", "fa-list"),
             ("task", "子智能体委派", "fa-sitemap"), ("memory", "长期记忆（工作空间）", "fa-brain"),
             ("warehouse", "数仓检索", "fa-database"), ("campus_knowledge", "校园知识库检索", "fa-book-open"),
             ("mcp_search", "MCP 网络搜索", "fa-search")]
    titles = ["校园办事指南", "课程资料与复习指引", "新生入学手册", "校园生活常见问题", "校内部门联系方式"]
    docs = [{"id": n + 1, "title": titles[n] if n < 5 else f"附加资料 {n + 1}"} for n in range(31)]
    html = Loader(str(ROOT / "app/templates")).load("admin/employees.html").generate(
        title="数字员工", username="preview", role="admin", site_name="西华师大 · 智慧校园",
        site_favicon="", site_logo="", active_nav="/admin/employees", nav=[], page_name="数字员工",
        employee_page_size=12, json_encode=json.dumps,
        tool_options=[{"id": key, "label": label, "icon": "fas " + icon} for key, label, icon in tools],
        knowledge_options=docs, static_url=lambda path: "/static/" + path,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'),
    )
    original = "# 角色与职责\n你是西华师范大学校园综合助手，为师生提供学习与校园生活相关的信息。\n\n# 回答要求\n- 优先依据已绑定的资料回答。\n- 无法确认时明确说明，不编造信息。\n\n<!-- knowledge-binding:start -->\n保留已有规则。\n<!-- knowledge-binding:end -->"
    row = {"id": 1, "name": "西华师大小助手", "description": "校园综合助手", "instructions": original,
           "instructions_preview": "校园综合助手", "avatar": "fas fa-user-tie", "link_files": ["guide.md"],
           "tools": [key for key, _, _ in tools[2:]], "rag_kb_ids": ["1", "2"], "workspace_path": "workspace",
           "model_binding": "", "enabled": 1, "is_default": 1, "enable_long_term_memory": 1,
           "enable_experience_capture": 1}
    writes = []
    fail_next_save = False

    async def route(request_route):
        nonlocal fail_next_save
        request = request_route.request
        path = urlsplit(request.url).path
        if path == "/admin/employees":
            return await request_route.fulfill(body=html, content_type="text/html; charset=utf-8")
        if path.startswith("/static/"):
            file = ROOT / "app" / path.lstrip("/")
            return await request_route.fulfill(path=str(file)) if file.is_file() else await request_route.abort()
        if path == "/api/admin/employees/files":
            data = {"ok": True, "dirs": [], "mds": [{"path": "extra.md", "size": 42}]}
        elif path == "/api/admin/employees/1" and request.method == "GET":
            data = {"ok": True, "row": row, "instructions": row["instructions"]}
        elif path.startswith("/api/admin/employees") and request.method == "POST":
            if fail_next_save:
                fail_next_save = False
                return await request_route.fulfill(json={"ok": False, "error": "保存失败测试"})
            writes.append(request.post_data_json)
            row.update(request.post_data_json)
            data = {"ok": True, "id": 1}
        elif path == "/api/admin/employees":
            data = {"ok": True, "list": [row], "total": 1}
        else:
            data = {"ok": True}
        await request_route.fulfill(json=data)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge")
        page = await browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.route("**/*", route)
        await page.goto("http://campus.test/admin/employees")
        await page.locator('[data-act="edit"]').click()
        dialog = page.locator(".emp-config-layer")
        await page.locator("#empInstr-text").wait_for()
        assert await page.locator("#empInstr-text").input_value() == original
        assert await page.locator("#empIconPicker").is_hidden()
        assert await page.locator("#empToolChips").is_hidden()
        files_bounds = await page.locator('.emp-config-files summary').bounding_box()
        footer_bounds = await dialog.locator('.layui-layer-btn').bounding_box()
        assert files_bounds['y'] + files_bounds['height'] < footer_bounds['y']
        await page.screenshot(path=str(OUTPUT / "prompt-desktop.png"), full_page=True, animations="disabled")
        await page.locator('[data-md="mode-preview"]').click()
        assert await page.locator("#empInstr-prev").is_visible()
        assert await page.locator("#empInstr-prev script").count() == 0
        await page.locator('[data-md="mode-split"]').click()
        assert await page.locator("#empInstr-text").is_visible()
        await page.locator('[data-md="mode-edit"]').click()
        assert await page.locator("#empInstr-text").input_value() == original
        await page.locator('.emp-md-more summary').click()
        await page.locator('.emp-md-more summary').press('Escape')
        assert await dialog.is_visible()
        assert await page.locator('.emp-md-more').get_attribute('open') is None

        await page.locator("#emp-tab-prompt").press("ArrowRight")
        assert await page.locator("#emp-tab-knowledge").get_attribute("aria-selected") == "true"
        assert await page.locator("#empToolChips input").count() == 7
        assert "2 / 30" in await page.locator("#empKnowledgeCount").inner_text()
        await page.screenshot(path=str(OUTPUT / "knowledge-desktop.png"), full_page=True, animations="disabled")
        await page.locator("#empKnowledgeSearch").fill("不存在的文档")
        assert await page.locator("#empKnowledgeNoResults").is_visible()
        await page.locator("#empKnowledgeSearch").fill("新生")
        await page.locator('#empKnowledgeOptions input[value="3"]').check()
        await page.locator("#empKnowledgeSearch").fill("")
        assert "3 / 30" in await page.locator("#empKnowledgeCount").inner_text()
        for n in range(4, 31):
            await page.locator(f'#empKnowledgeOptions input[value="{n}"]').check()
        await page.locator('#empKnowledgeOptions input[value="31"]').click()
        assert not await page.locator('#empKnowledgeOptions input[value="31"]').is_checked()
        for n in range(4, 31):
            await page.locator(f'#empKnowledgeOptions input[value="{n}"]').uncheck()
        await page.locator('#empToolChips input[value="campus_knowledge"]').uncheck()

        await page.locator("#emp-tab-advanced").click()
        await page.locator('[name="model_binding"]').fill("2")
        await page.screenshot(path=str(OUTPUT / "advanced-desktop.png"), full_page=True, animations="disabled")
        await page.locator("#emp-tab-prompt").click()
        assert await page.locator("#empInstr-text").input_value() == original
        await page.locator(".emp-avatar-menu summary").click()
        await page.locator('[data-icon="fas fa-robot"]').click()
        assert await page.locator("#empCurrentIcon").get_attribute("class") == "fas fa-robot"
        await page.locator(".emp-config-files summary").click()
        await page.locator("#empBrowseBtn").click()
        await page.locator('[data-link="extra.md"]').click()
        await page.locator('.layui-layer:has(#empBrowseMain) .layui-layer-close').click()
        assert "2 个文件" in await page.locator("#empLinkedCount").inner_text()

        await dialog.locator(".layui-layer-btn1").click()
        await page.get_by_text("有未保存的更改，确定放弃吗？", exact=True).wait_for()
        await page.get_by_text("继续编辑", exact=True).click()
        assert await dialog.is_visible()
        fail_next_save = True
        await dialog.locator(".layui-layer-btn0").click()
        await page.get_by_text("保存失败测试", exact=True).wait_for()
        assert await dialog.is_visible()
        assert await page.locator("#empInstr-text").input_value() == original
        await dialog.locator('.layui-layer-btn0[aria-disabled="false"]').click()
        await dialog.wait_for(state="hidden")
        assert writes[-1]["instructions"] == original
        assert writes[-1]["rag_kb_ids"] == ["1", "2", "3"]
        assert "campus_knowledge" not in writes[-1]["tools"]
        assert writes[-1]["link_files"] == ["guide.md", "extra.md"]
        assert writes[-1]["model_binding"] == "2"
        await page.locator('[data-act="edit"]').click()
        await page.locator("#emp-tab-knowledge").click()
        assert not await page.locator('#empToolChips input[value="campus_knowledge"]').is_checked()
        assert await page.locator('#empKnowledgeOptions input[value="3"]').is_checked()

        for width in (390, 320):
            await page.set_viewport_size({"width": width, "height": 844})
            await page.locator("#emp-tab-prompt").click()
            await page.screenshot(path=str(OUTPUT / f"prompt-mobile-{width}.png"), full_page=True, animations="disabled")
            await page.locator("#emp-tab-knowledge").click()
            assert await dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
            bounds = await dialog.locator(".layui-layer-btn0").bounding_box()
            assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= width and bounds["y"] + bounds["height"] <= 844
            await page.screenshot(path=str(OUTPUT / f"knowledge-mobile-{width}.png"), full_page=True, animations="disabled")
        await dialog.locator(".layui-layer-btn1").click()
        await dialog.wait_for(state="hidden")
        await page.locator("#empAdd").click()
        await page.locator(".emp-config-layer .layui-layer-btn0").click()
        await page.get_by_text("请填写数字员工名称", exact=True).wait_for()
        assert await page.locator('[name="name"]').evaluate("el => el === document.activeElement")
        assert not errors, errors
        await browser.close()
    print("PASS: classic theme dialog, tabs/keyboard, markdown preservation/modes, icon/files, document search/30 limit, tools, dirty cancel, failed save, CRUD replay, 390/320px layout")


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
