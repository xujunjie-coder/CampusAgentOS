"""Check the real temporary-chat picker CSS with an overflowing assistant list."""
import asyncio
from pathlib import Path
import re
from types import SimpleNamespace

from playwright.async_api import async_playwright
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]


async def main():
    html = Loader(str(ROOT / "app/templates")).load("index.html").generate(
        title="布局验证", username="preview", role="user", site_name="智慧校园",
        site_favicon="", static_url=lambda path: "/static/" + path,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b""),
    ).decode()
    # Keep the real template while avoiding external assets and API dependencies.
    html = re.sub(r"<script\b[^>]*>.*?</script>", "", html, flags=re.S | re.I)
    html = re.sub(r"<link\b[^>]*>", "", html, flags=re.I)
    css = (ROOT / "app/static/css/chat.css").read_text(encoding="utf-8")
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge", timeout=15000)
        try:
            page = await browser.new_page()
            await page.route("**/*", lambda route: route.abort())
            for width, height in [(1365, 900), (390, 844)]:
                await page.set_viewport_size({"width": width, "height": height})
                await page.set_content(html, wait_until="domcontentloaded")
                await page.add_style_tag(content="body { margin: 0; }\n" + css)
                await page.evaluate("""() => {
                    document.querySelector('#chatApp').classList.add('is-temporary', 'is-temporary-empty');
                    document.querySelector('#chatAsstList').innerHTML = Array.from({length: 12}, (_, i) =>
                        `<button class="chat-asst-item"><span class="chat-asst-item-main">
                        <span class="chat-asst-item-name">校园助手 ${i + 1}</span>
                        <span class="chat-asst-item-desc">提供校园资料查询与解答，支持课程和校园生活问题。</span>
                        </span></button>`).join('');
                }""")
                panel = page.locator("#chatAsstPanel")
                assert not await panel.is_visible()
                await page.wait_for_timeout(350)
                before = await page.locator("#composerInner").bounding_box()
                await panel.evaluate("el => el.hidden = false")
                await page.wait_for_timeout(200)
                bounds = await panel.bounding_box()
                listing = await page.locator("#chatAsstList").bounding_box()
                assert listing["y"] + listing["height"] <= bounds["y"] + bounds["height"]
                assert await page.locator("#chatAsstList").evaluate(
                    "el => el.scrollHeight > el.clientHeight")
                await page.locator("#chatAsstList").evaluate("el => el.scrollTop = el.scrollHeight")
                last = await page.locator(".chat-asst-item").last.bounding_box()
                assert last["y"] + last["height"] <= bounds["y"] + bounds["height"]
                after = await page.locator("#composerInner").bounding_box()
                assert all(abs(before[key] - after[key]) < 1 for key in before), (before, after)
                await panel.evaluate("el => el.hidden = true")
                assert not await panel.is_visible()
                print(f"PASS {width}x{height}: contained list, scroll to last item, stable composer, hidden menu", flush=True)
        finally:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
