"""Exercise the real map template, local GLBs and progressive-disclosure controls."""
import asyncio
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "outputs/campus-map-ui"


async def main():
    html = Loader(str(ROOT / "app/templates")).load("campus_map.html").generate(
        title="校区地图", site_name="智慧校园", site_favicon="",
        static_url=lambda path: "/static/" + path,
    )

    async def route(request_route):
        path = urlsplit(request_route.request.url).path
        if path == "/campus-map":
            return await request_route.fulfill(body=html, content_type="text/html; charset=utf-8")
        if path.startswith("/static/"):
            file = ROOT / "app" / path.lstrip("/")
            if file.is_file():
                return await request_route.fulfill(path=str(file))
        await request_route.abort()

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge")
        page = await browser.new_page(viewport={"width": 1440, "height": 960}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.route("**/*", route)
        await page.goto("http://campus.test/campus-map")
        await page.locator("#mapSearch:not([disabled])").wait_for(timeout=45000)
        assert await page.locator("#mapStatus").is_hidden()
        assert await page.locator("#mapCategoryBar").is_hidden()
        assert await page.locator("#mapMeasure").is_hidden()
        assert await page.locator("#mapStage canvas").count() == 1
        assert await page.evaluate("document.documentElement.scrollHeight <= innerHeight")
        await page.screenshot(path=str(OUTPUT / "desktop-xingshu.png"), full_page=True)

        await page.locator("#mapCategoryMenu summary").click()
        await page.locator('[data-category="teaching"]').click()
        assert await page.locator("#mapCategoryLabel").inner_text() == "主要教学楼"
        assert await page.locator("#mapCategoryMenu").get_attribute("open") is None
        await page.locator("#mapCategoryMenu summary").press("Enter")
        await page.keyboard.press("Escape")
        assert await page.locator("#mapCategoryMenu summary").evaluate("el => el === document.activeElement")
        await page.locator("#mapCategoryMenu summary").click()
        await page.locator('[data-category="all"]').click()

        await page.locator("#mapSearch").fill("图书馆")
        await page.locator("#mapSearch").press("ArrowDown")
        await page.locator("#mapSearch").press("Enter")
        assert await page.locator("#mapBuildingDetail").is_visible()
        assert "图书馆" in await page.locator("#mapDetailName").inner_text()
        await page.locator("#mapCloseDetail").click()
        await page.locator("#mapSearch").fill("第二学生食堂")
        await page.locator("#mapSearch").press("ArrowDown")
        await page.locator("#mapSearch").press("Enter")
        detail = page.locator("#mapBuildingDetail")
        assert await page.locator("#mapDetailName").inner_text() == "第二学生食堂"
        assert await page.locator("#mapDetailPosition").inner_text() == "E 193 m · N 199 m"
        assert await page.locator("#mapDetailHeight").inner_text() == "4 m"
        assert await detail.locator("#mapDetailReview, #mapDetailNote, #mapDetailId").count() == 0
        await page.locator("#mapDetailFocus").press("Enter")
        assert await detail.is_visible()
        await page.locator("#mapStage").screenshot(path=str(OUTPUT / "detail-desktop.png"))
        await page.locator("#mapDetailMeasure").click()
        assert await detail.is_hidden()
        assert await page.locator("#mapMeasurePanel").is_visible()
        assert "终点" in await page.locator("#mapMeasureResult").inner_text()
        await page.locator("#mapStage canvas").focus()
        await page.keyboard.press("Escape")
        await page.locator("#mapReset").click()

        await page.locator("#mapToolsMenu summary").click()
        await page.locator("#mapGuideToggle").click()
        assert await page.locator("#mapGuidePanel").is_visible()
        await page.locator("#mapGuideClose").click()
        await page.locator("#mapToolsMenu summary").click()
        await page.locator("#mapMeasure").click()
        assert await page.locator("#mapMeasurePanel").is_visible()
        assert await page.locator("#mapTop").get_attribute("aria-pressed") == "true"
        await page.locator("#mapStage canvas").focus()
        await page.keyboard.press("Enter")
        await page.keyboard.press("ArrowRight")
        await page.keyboard.press("Enter")
        assert "米" in await page.locator("#mapMeasureResult").inner_text()
        await page.keyboard.press("Escape")
        await page.locator("#mapPerspective").click()
        await page.locator("#mapToolsMenu summary").click()
        await page.locator('[data-pan="up"]').click()
        assert await page.locator("#mapToolsMenu").get_attribute("open") is not None
        await page.keyboard.press("Escape")
        await page.locator("#mapReset").click()

        await page.locator("#mapToolsMenu summary").click()
        await page.locator("#mapFullscreen").click()
        assert await page.evaluate("document.fullscreenElement?.id") == "campusMapShell"
        await page.locator("#mapToolsMenu summary").click()
        await page.locator("#mapFullscreen").click()
        assert await page.evaluate("document.fullscreenElement === null")

        await page.locator(".map-sources summary").click()
        assert await page.get_by_role("link", name="SCSWiki", exact=True).is_visible()
        await page.screenshot(path=str(OUTPUT / "sources.png"), full_page=True)
        await page.keyboard.press("Escape")

        await page.locator("#mapCampusHuafeng").click()
        await page.locator("#mapSearch:not([disabled])").wait_for(timeout=45000)
        assert await page.locator("#mapCampusHuafeng").get_attribute("aria-pressed") == "true"
        assert await page.locator("#mapCategoryLabel").inner_text() == "地点分类"
        assert await page.locator("#mapStatus").is_hidden()
        await page.screenshot(path=str(OUTPUT / "desktop-huafeng.png"), full_page=True)

        for name, position in (
            ("办公大楼（主体楼块）", "E 530 m · N 150 m"),
            ("桃园餐厅", "E 808 m · N 733 m"),
            ("致远楼", "E 265 m · N -299 m"),
        ):
            await page.locator("#mapSearch").fill(name)
            await page.locator("#mapSearch").press("ArrowDown")
            await page.locator("#mapSearch").press("Enter")
            assert await page.locator("#mapDetailName").inner_text() == name
            assert await page.locator("#mapDetailPosition").inner_text() == position
            await page.locator("#mapCloseDetail").click()

        for width in (390, 320):
            await page.set_viewport_size({"width": width, "height": 844})
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            await page.locator("#mapCategoryMenu summary").click()
            box = await page.locator("#mapCategoryBar").bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= width
            await page.keyboard.press("Escape")
            await page.locator("#mapToolsMenu summary").click()
            await page.locator("#mapGuideToggle").click()
            assert await page.locator("#mapGuideClose").is_visible()
            await page.locator("#mapGuideClose").click()
            await page.locator("#mapSearch").fill("朝阳门")
            await page.locator("#mapSearch").press("ArrowDown")
            await page.locator("#mapSearch").press("Enter")
            assert await page.locator("#mapDetailHeightRow").is_hidden()
            assert await detail.evaluate("el => el.scrollWidth === el.clientWidth && el.getBoundingClientRect().right <= innerWidth")
            await page.locator("#mapDetailFocus").click(trial=True)
            await page.locator("#mapDetailMeasure").click(trial=True)
            await page.screenshot(path=str(OUTPUT / f"mobile-{width}.png"), full_page=True)
            await page.locator("#mapCloseDetail").click()
            assert await detail.is_hidden()

        assert not errors, errors
        failure_page = await browser.new_page()
        async def fail_model(request_route):
            if urlsplit(request_route.request.url).path.endswith(".glb"):
                return await request_route.abort()
            await route(request_route)
        await failure_page.route("**/*", fail_model)
        await failure_page.goto("http://campus.test/campus-map")
        await failure_page.get_by_text("加载行署校区三维地图失败", exact=False).wait_for()
        assert await failure_page.locator("#mapSearch").is_disabled()
        assert await failure_page.locator("#mapCampusHuafeng").is_enabled()
        await failure_page.locator(".map-sources summary").click()
        assert await failure_page.get_by_role("link", name="SCSWiki", exact=True).is_visible()
        await browser.close()
    print("PASS: two local GLBs, search, categories, keyboard menus, guide, measurement, pan, fullscreen, sources, 390/320px layout, failed-load state; no JS errors")


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
