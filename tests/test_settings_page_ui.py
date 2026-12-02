"""Real settings template/assets with isolated mock writes; never switches a real database."""
import asyncio
import base64
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/settings-page-ui'


async def main():
    values = dict(site_name='西华师大·智慧校园', site_subtitle='校园智能服务平台',
                  site_logo='', site_favicon='', ui_watermark='1', dashboard_refresh='10',
                  tts_voice='已保存的中文语音', tts_rate='1.05', tts_autoplay='1', asr_enabled='1',
                  face_engine='auto', face_threshold='0.35', session_ttl_hours='12',
                  login_max_fails='5', login_lock_minutes='10', audit_keep_days='30')
    names = ['数字员工', '数据采集', '数据仓库', '智能舆情', '运行报表', '工具链路', '系统设置']
    nav = [dict(has_children=False, active=n == '系统设置', label=n, icon='fas fa-cog', url='#') for n in names]
    html = Loader(str(ROOT / 'app/templates')).load('admin/settings.html').generate(
        title='系统设置', username='preview', role='admin', site_name=values['site_name'],
        site_logo='', site_favicon='', active_nav='/admin/settings', nav=nav, page_name='系统设置',
        static_url=lambda path: '/static/' + path, values=values,
        database=dict(ok=True, label='SQLite', target='示例数据库', driver='sqlite', error=''),
        mysql=dict(host='127.0.0.1', port=3306, user='root', password='********', name='campus', charset='utf8mb4'),
        drivers=[dict(code='sqlite', label='SQLite（默认，零配置）'), dict(code='mysql', label='MySQL')],
        face_engines=[dict(code='auto', label='自动（优先 ONNX，缺失则降级）'), dict(code='fallback', label='轻量降级后端')],
        env_path='.env', _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'))
    calls, errors = [], []
    fail = False
    hold = None
    requested = asyncio.Event()

    async def route(r):
        nonlocal fail
        path = urlsplit(r.request.url).path
        if path == '/admin/settings':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if path.startswith('/static/'):
            if path == '/static/uploads/brand/mock.png':
                return await r.fulfill(content_type='image/png', body=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='))
            file = ROOT / 'app' / path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if path == '/api/admin/settings':
            data = r.request.post_data_json
            calls.append(data)
            requested.set()
            if hold is not None:
                await hold.wait()
            if fail:
                fail = False
                return await r.fulfill(status=400, json=dict(ok=False, error='保存失败 <script>示例</script>'))
            if data['action'] == 'brand':
                return await r.fulfill(json=dict(ok=True, url='/static/uploads/brand/mock.png', size=68, ext='png'))
            if data['action'] == 'db_test':
                return await r.fulfill(json=dict(ok=True, version='MySQL mock', detail='示例连接'))
            return await r.fulfill(json=dict(ok=True, saved=data.get('values', {})))
        await r.fulfill(json={'ok': True})

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport=dict(width=1440, height=1000), reduced_motion='reduce')
        page.on('pageerror', lambda err: errors.append(str(err)))
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/settings')
        await expect(page.locator('#brandPreviewName')).to_have_text(values['site_name'])
        for group in ('brand', 'voice', 'security', 'db'):
            assert await page.locator('#form-' + group).count() == 1
        assert await page.locator('#btnSaveBrand').evaluate("el => el.form.id") == 'form-brand'
        assert await page.locator('#btnSaveVoice').evaluate("el => el.form.id") == 'form-voice'
        await page.screenshot(path=str(OUTPUT / 'desktop.png'), full_page=True)
        await page.locator('#siteSubtitle').fill('<img src=x onerror=alert(1)>')
        assert await page.locator('#brandPreviewSubtitle img').count() == 0
        await expect(page.locator('#brandPreviewSubtitle')).to_have_text('<img src=x onerror=alert(1)>')
        await page.locator('#siteSubtitle').fill('新的校园服务副标题')
        await expect(page.locator('#settingsStatus')).to_contain_text('未保存')
        assert await page.evaluate("(() => {const e=new Event('beforeunload',{cancelable:true}); dispatchEvent(e);return e.defaultPrevented;})()")
        await page.locator('#tab-brand').focus()
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('#panel-voice')).to_be_visible()
        await expect(page.locator('#ttsVoice')).to_have_value('已保存的中文语音')
        await page.evaluate("speechSynthesis.dispatchEvent(new Event('voiceschanged'))")
        await expect(page.locator('#ttsVoice')).to_have_value('已保存的中文语音')
        await page.locator('#ttsRate').fill('1.25')
        await page.locator('#btnSaveVoice').click()
        await expect(page.locator('#feedback-voice')).to_contain_text('已保存')
        assert calls[-1]['values']['tts_voice'] == '已保存的中文语音'
        await page.screenshot(path=str(OUTPUT / 'voice.png'), full_page=True)
        await page.locator('#tab-brand').click()
        await expect(page.locator('#siteSubtitle')).to_have_value('新的校园服务副标题')
        await expect(page.locator('#settingsStatus')).to_contain_text('未保存')
        requested.clear()
        hold = asyncio.Event()
        fail = True
        await page.locator('#btnSaveBrand').click()
        await asyncio.wait_for(requested.wait(), 5)
        await expect(page.locator('#btnSaveBrand')).to_be_disabled()
        await expect(page.locator('#siteName')).to_be_disabled()
        count = len(calls)
        await page.locator('#form-brand').evaluate("el => el.dispatchEvent(new Event('submit',{cancelable:true}))")
        assert len(calls) == count
        hold.set()
        await expect(page.locator('#feedback-brand')).to_contain_text('保存失败')
        assert await page.locator('#feedback-brand script').count() == 0
        await expect(page.locator('#siteSubtitle')).to_have_value('新的校园服务副标题')
        hold = None
        await page.locator('#btnSaveBrand').click()
        await expect(page.locator('#settingsStatus')).to_be_empty()
        assert 'site_logo' not in calls[-1]['values']  # icon writes remain immediate and independent
        await page.locator('#dashboardRefresh').fill('2')
        count = len(calls)
        await page.locator('#btnSaveBrand').click()
        assert len(calls) == count
        await page.locator('#dashboardRefresh').fill('10')
        await page.locator('#logoFile').set_input_files(dict(name='large.png', mimeType='image/png', buffer=b'x' * 65537))
        await expect(page.locator('#feedback-brand')).to_contain_text('超过 64 KB')
        assert len(calls) == count
        fail = True
        await page.locator('#logoFile').set_input_files(dict(name='bad.png', mimeType='image/png', buffer=b'example'))
        await expect(page.locator('#feedback-brand')).to_contain_text('保存失败')
        await expect(page.locator('#siteLogo')).to_have_value('')
        await expect(page.locator('#btnPickLogo')).to_be_enabled()
        await page.locator('#logoFile').set_input_files(dict(name='small.png', mimeType='image/png', buffer=b'example'))
        await expect(page.locator('#feedback-brand')).to_contain_text('立即保存')
        assert calls[-1]['action'] == 'brand'
        await expect(page.locator('#settingsStatus')).to_be_empty()
        await page.locator('#tab-security').click()
        await page.locator('#loginFails').fill('6')
        await page.locator('#btnSaveSecurity').click()
        await expect(page.locator('#feedback-security')).to_contain_text('新登录')
        assert calls[-1]['values']['login_max_fails'] == '6'
        await page.screenshot(path=str(OUTPUT / 'security.png'), full_page=True)
        await page.locator('#tab-db').click()
        await expect(page.locator('#mysqlFields')).to_be_hidden()
        await page.get_by_role('radio', name='MySQL', exact=True).check()
        await expect(page.locator('#mysqlFields')).to_be_visible()
        await page.locator('#btnTestDb').click()
        await expect(page.locator('#feedback-db')).to_contain_text('测试通过')
        assert calls[-1]['driver'] == 'mysql' and 'password' not in calls[-1]['params']
        await page.locator('#dbHost').fill('db.example')
        await expect(page.locator('#feedback-db')).not_to_contain_text('测试通过')
        fail = True
        await page.locator('#btnTestDb').click()
        await expect(page.locator('#feedback-db')).to_contain_text('保存失败')
        await expect(page.locator('#dbHost')).to_have_value('db.example')
        await page.locator('#btnTestDb').click()
        await expect(page.locator('#feedback-db')).to_contain_text('测试通过')
        await page.screenshot(path=str(OUTPUT / 'database.png'), full_page=True)
        await page.locator('#btnSwitchDb').click()
        await expect(page.locator('.layui-layer-dialog')).to_contain_text('历史数据不会自动迁移')
        await expect(page.locator('#btnSwitchDb')).to_be_disabled()
        await page.keyboard.press('Escape')
        await expect(page.locator('#btnSwitchDb')).to_be_enabled()
        assert not any(call['action'] == 'db_switch' for call in calls)
        for width in (390, 320):
            await page.set_viewport_size(dict(width=width, height=844))
            for group in ('brand', 'voice', 'security', 'db'):
                await page.locator('#tab-' + group).click()
                assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, group)
                await page.screenshot(path=str(OUTPUT / f'{group}-{width}.png'), full_page=True)
                action = page.locator('#panel-' + group + ' button').last
                await action.scroll_into_view_if_needed()
                bounds = await action.bounding_box()
                assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width
                assert bounds['y'] >= 60 and bounds['y'] + bounds['height'] <= 800
                if group == 'brand':
                    await page.screenshot(path=str(OUTPUT / f'brand-bottom-{width}.png'), full_page=True)
        # A successful mock switch sends the chosen parameters only after explicit confirmation.
        await page.locator('#dbPassword').fill('mock-password')
        await page.locator('#btnSwitchDb').click()
        await page.locator('.layui-layer-btn0').press('Enter')
        await page.wait_for_url('**/auth/login?next=/admin/settings')
        assert calls[-1]['action'] == 'db_switch' and calls[-1]['params']['password'] == 'mock-password'
        assert not errors, errors
        # Unsupported speech API preserves the saved selection and other settings remain editable.
        second = await browser.new_page()
        await second.add_init_script("Object.defineProperty(window,'speechSynthesis',{value:undefined})")
        await second.route('**/*', route)
        await second.goto('http://campus.test/admin/settings')
        await second.locator('#tab-voice').click()
        await expect(second.locator('#ttsVoice')).to_be_disabled()
        await expect(second.locator('#ttsVoice')).to_have_value('已保存的中文语音')
        await second.locator('#btnSaveVoice').click()
        await expect(second.locator('#feedback-voice')).to_contain_text('已保存')
        await expect(second.locator('#ttsVoice')).to_be_disabled()
        await browser.close()
    print('PASS settings UI: tabs/drafts, safe preview, save failure/retry/locking, upload limits, voice retention, DB test/confirmation/switch mocks, 390/320px all tabs')


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
