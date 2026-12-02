"""Real template/browser checks for the opt-in thinking composer and replay."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

from playwright.async_api import async_playwright
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "outputs/chat-thinking-ui"


async def main():
    html = Loader(str(ROOT / "app/templates")).load("index.html").generate(
        title="对话大厅", username="preview", role="user", site_name="智慧校园", site_favicon="",
        static_url=lambda path: "/static/" + path,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'),
    )
    assistant = {"id": 1, "name": "校园助手", "tools": [], "avatar": "fas fa-robot"}
    histories, requests = {}, []
    pending, release = asyncio.Event(), asyncio.Event()
    summary = "已核对资料的适用年份与来源。\n<script>sample</script>"

    async def route(request_route):
        request = request_route.request
        url = urlsplit(request.url)
        if url.path == "/":
            return await request_route.fulfill(body=html, content_type="text/html; charset=utf-8")
        if url.path.startswith("/static/"):
            file = ROOT / "app" / url.path.lstrip("/")
            if file.is_file():
                return await request_route.fulfill(path=str(file))
            return await request_route.abort()
        if url.path == "/api/assistants":
            payload = {"list": [assistant], "selected_id": 1, "selected": assistant}
        elif url.path == "/api/history":
            query = parse_qs(url.query)
            session = query.get("session_id", ["default"])[0]
            payload = ([{"session_id": key, "title": "思考验证"} for key in histories]
                       if query.get("sessions") else histories.get(session, []))
        elif url.path == "/api/chat":
            data = request.post_data_json
            requests.append(data)
            thinking = data["thinking"]
            text = data["message"]
            shown_summary = summary if text == "等待验证" else "已核对资料的适用年份与来源，以下整理申请条件、材料和待确认事项。"
            if text == "等待验证":
                pending.set()
                await release.wait()
            events = []
            if thinking:
                enabled = text != "不支持"
                events.append(("thinking", {"enabled": enabled, "message": "" if enabled else "当前模型未配置思考能力，本次使用普通模式。"}))
                if text not in ("无思考", "不支持", "异常"):
                    events.extend([("reasoning", {"text": part}) for part in shown_summary.splitlines(keepends=True)])
            if text == "异常":
                events.append(("error", {"message": "模型暂不可用"}))
            else:
                events.extend([("delta", "请以当年的正式通知为准。"), ("done", {})])
                if not data.get("temporary"):
                    histories.setdefault(data["session_id"], []).extend([
                        {"role": "user", "content": text},
                        {"role": "assistant", "content": "请以当年的正式通知为准。", "thinking_requested": thinking,
                         "reasoning_content": shown_summary if thinking and text not in ("无思考", "不支持") else "", "employee_name": "校园助手"},
                    ])
            body = "".join(f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n" for event, payload in events)
            return await request_route.fulfill(body=body, content_type="text/event-stream")
        else:
            payload = []
        await request_route.fulfill(json=payload)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge")
        page = await browser.new_page(viewport={"width": 1365, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.route("**/*", route)
        await page.goto("http://campus.test/")
        await page.locator("#sendBtn:not([disabled])").wait_for()
        button = page.locator("#deepThinkingBtn")
        assert await button.get_attribute("aria-pressed") == "false"

        async def send(text):
            await page.locator("#chatInput").fill(text)
            await page.locator("#sendBtn").click()
            await page.locator("#sendBtn:not([disabled])").wait_for()

        await send("普通回答")
        assert requests[-1]["thinking"] is False
        assert await page.locator(".chat-thinking-process:visible").count() == 0
        await button.click()
        assert await button.get_attribute("aria-pressed") == "true"
        await page.locator("#chatInput").fill("等待验证")
        await page.locator("#sendBtn").click()
        await asyncio.wait_for(pending.wait(), 5)
        assert await button.is_disabled()
        assert await page.locator(".chat-thinking-process").last.is_visible()
        release.set()
        await page.locator("#sendBtn:not([disabled])").wait_for()
        card = page.locator(".chat-thinking-process").last
        assert requests[-1]["thinking"] is True
        assert await card.get_attribute("open") is not None
        assert await card.locator(".chat-thinking-content").inner_text() == summary
        assert await card.locator("script").count() == 0
        assert await card.locator(".chat-thinking-status").inner_text() == "已完成"
        await card.locator("summary").press("Enter")
        assert await card.get_attribute("open") is None
        await card.locator("summary").press("Enter")
        await page.screenshot(path=str(OUTPUT / "desktop.png"), full_page=True, animations="disabled")
        await page.reload()
        await page.locator(".chat-thinking-process:visible").wait_for()
        assert await page.locator(".chat-thinking-content").last.inner_text() == summary
        assert await button.get_attribute("aria-pressed") == "false"
        await button.click()
        await send("无思考")
        assert await page.locator(".chat-thinking-content").last.inner_text() == "本次未返回思考内容。"
        await send("不支持")
        assert "未配置思考能力" in await page.locator(".chat-thinking-content").last.inner_text()
        await send("异常")
        assert await page.locator(".chat-thinking-status").last.inner_text() == "已中断"
        await button.click()
        await send("再普通回答")
        assert requests[-1]["thinking"] is False
        assert await page.locator(".chat-thinking-process").last.is_hidden()

        for width in (390, 320):
            # The existing compact layout hides the sidebar; enter temporary mode first.
            await page.set_viewport_size({"width": 1365, "height": 900})
            await page.locator("#temporaryChatBtn").click()
            await page.set_viewport_size({"width": width, "height": 844})
            await button.click()
            await send("临时聊天")
            assert requests[-1]["temporary"] and requests[-1]["thinking"]
            assert requests[-1]["session_id"] not in histories
            assert await page.locator(".chat-thinking-process").last.is_visible()
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            bounds = await button.bounding_box()
            assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= width
            await page.screenshot(path=str(OUTPUT / f"mobile-{width}.png"), full_page=True, animations="disabled")
            await button.click()
        await page.set_viewport_size({"width": 1365, "height": 900})
        await page.locator("#exitTemporaryBtn").click()
        await button.click()
        await send("请帮我梳理奖学金申请需要核实的信息。")
        await page.locator("#chatInput").focus()
        await page.screenshot(path=str(OUTPUT / "desktop.png"), full_page=True, animations="disabled")
        assert not errors, errors
        await browser.close()
    print("PASS: on/off request, busy lock, expansion, keyboard collapse, safe text, history reload, no-content/unsupported/error states, temporary chat, 390/320px layout")


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
