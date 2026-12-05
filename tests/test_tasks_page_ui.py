"""Real task UI with isolated API mocks; never runs a scheduler or sends notifications."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect
from tornado.template import Loader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'outputs/tasks-page-ui'


async def main():
    tasks = [dict(id=i + 1, name=name, description=desc, task_type=kind,
                  schedule_type='cron' if i == 0 else 'interval', cron_expr='0 12 * * *',
                  interval_seconds=86400, enabled=1, last_status='success',
                  last_run_at='2026-12-03 12:02:24', next_run_at='2026-12-04 12:00:00',
                  params={}, notify_on='fail', notify_channel='none')
             for i, (name, desc, kind) in enumerate([
                 ('西华师大频道每日热门舆情', '每日汇总频道热门话题', 'qq_channel_daily'),
                 ('每日会话归档', '归档超过保留期的历史会话', 'auto_archive'),
                 ('每日日志清理', '清理过期登录审计与任务日志', 'log_cleanup')])]
    scheduler = dict(engine='apscheduler', notify=dict(email=dict(available=True), qq=dict(available=True)))
    html = Loader(str(ROOT / 'app/templates')).load('admin/tasks.html').generate(
        title='定时任务', username='preview', role='admin', site_name='西华师大·智慧校园',
        site_logo='', site_favicon='', active_nav='/admin/tasks', page_name='定时任务',
        nav=[dict(has_children=False, active=True, label='定时任务', icon='fas fa-clock', url='/admin/tasks')],
        static_url=lambda path: '/static/' + path, scheduler=scheduler, json_encode=json.dumps,
        task_types=dict(qq_channel_daily='频道热门话题日报', auto_archive='自动归档', log_cleanup='日志清理'),
        schedule_types=dict(interval='间隔', cron='Cron'), notify_on=dict(fail='失败', always='总是'),
        notify_channels=dict(none='不通知', email='邮件', qq='QQ'), page_size=20,
        _tt_modules=SimpleNamespace(xsrf_form_html=lambda: b'<input name="_xsrf" value="test" hidden>'))
    calls, errors = [], []
    fail = False
    total = 3

    async def route(r):
        nonlocal fail
        url = urlsplit(r.request.url)
        if url.path == '/admin/tasks':
            return await r.fulfill(body=html, content_type='text/html; charset=utf-8')
        if url.path.startswith('/static/'):
            file = ROOT / 'app' / url.path.lstrip('/')
            return await r.fulfill(path=str(file)) if file.is_file() else await r.abort()
        if url.path.startswith('/api/admin/'):
            calls.append((r.request.method, url.path, parse_qs(url.query), r.request.post_data_json if r.request.post_data else None))
            if fail:
                fail = False
                return await r.fulfill(status=503, json=dict(ok=False, error='模拟服务不可用'))
            if url.path == '/api/admin/tasks' and r.request.method == 'GET':
                keyword = parse_qs(url.query).get('keyword', [''])[0]
                rows = [t for t in tasks if keyword in t['name']]
                status = parse_qs(url.query).get('status', [''])[0]
                if status:
                    rows = [t for t in rows if bool(t['enabled']) == (status == 'on')]
                return await r.fulfill(json=dict(ok=True, list=rows, total=total if len(rows) == 3 else len(rows)))
            if url.path.endswith('/toggle'):
                tasks[int(url.path.split('/')[-2]) - 1]['enabled'] = r.request.post_data_json['enabled']
            if url.path == '/api/admin/task-logs':
                return await r.fulfill(json=dict(ok=True, list=[], total=0))
            return await r.fulfill(json=dict(ok=True, scheduler=dict(engine='apscheduler', enabled_tasks=3), result=dict(ok=True, result='模拟完成', results=[])))
        return await r.fulfill(json=dict(ok=True))

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='msedge')
        page = await browser.new_page(viewport=dict(width=1600, height=1000), reduced_motion='reduce')
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.route('**/*', route)
        await page.goto('http://campus.test/admin/tasks')
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(3)
        await expect(page.locator('#taskEngineText')).to_have_text('APScheduler')
        await expect(page.locator('#schedulerReload')).to_be_hidden()
        assert await page.locator('#taskPager .layui-laypage-skip').count() == 0
        await page.screenshot(path=str(OUTPUT / 'desktop.png'), full_page=True)
        await page.locator('.task-global-menu summary').focus()
        await page.keyboard.press('Enter')
        await expect(page.locator('#schedulerReload')).to_be_visible()
        await page.keyboard.press('Escape')
        await expect(page.locator('#schedulerReload')).to_be_hidden()
        await page.locator('.task-global-menu summary').click()
        await page.locator('#schedulerReload').click()
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(3)
        assert any(c[1] == '/api/admin/scheduler' for c in calls)
        await page.locator('.task-global-menu summary').click()
        await page.locator('#notifyTest').click()
        await expect(page.locator('.task-notify-test')).to_be_visible()
        await page.locator('.layui-layer:has(.task-notify-test) .layui-layer-close').click()
        assert not any(c[1] == '/api/admin/notify/test' for c in calls)
        await page.locator('#taskKeyword').fill('会话')
        await page.locator('#taskKeyword').press('Enter')
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(1)
        await page.locator('#taskReset').click()
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(3)
        switch = page.get_by_role('switch').first
        await switch.focus()
        await page.keyboard.press('Space')
        await expect(page.get_by_role('switch').first).not_to_be_checked()
        assert any(c[1].endswith('/toggle') and c[3] == {'enabled': 0} for c in calls)
        await page.locator('.task-status-filter .layui-select-title').click()
        await page.locator('.task-status-filter dd[lay-value="off"]').click()
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(1)
        await page.locator('#taskReset').click()
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(3)
        await page.locator('button[data-act="run"]').first.click()
        await expect(page.locator('.layui-layer-dialog:not(.layui-layer-msg)')).to_contain_text('模拟完成')
        await page.locator('.layui-layer-dialog:not(.layui-layer-msg) .layui-layer-btn0').click()
        await page.locator('button[data-act="edit"]').first.click()
        await expect(page.locator('.task-form input[name="name"]')).to_have_value(tasks[0]['name'])
        await page.locator('.layui-layer:has(.task-form) .layui-layer-close').click()
        await page.locator('#taskAdd').click()
        await page.locator('.task-form input[name="name"]').fill('模拟新任务')
        await page.locator('.layui-layer:has(.task-form) .layui-layer-btn0').click()
        await expect(page.locator('.task-form')).to_have_count(0)
        assert any(c[0] == 'POST' and c[1] == '/api/admin/tasks' and c[3]['name'] == '模拟新任务' for c in calls)
        await page.locator('button[data-act="logs"]').first.click()
        await expect(page.locator('#logBody')).to_contain_text('暂无执行记录')
        await page.locator('.layui-layer:has(.task-logs) .layui-layer-close').click()
        await page.locator('.task-row-menu summary').last.click()
        await expect(page.locator('button[data-act="del"]').last).to_be_visible()
        await page.screenshot(path=str(OUTPUT / 'row-menu.png'), full_page=True)
        await page.locator('button[data-act="del"]').last.click()
        await expect(page.locator('.layui-layer-dialog:not(.layui-layer-msg)')).to_contain_text('删除')
        await page.locator('.layui-layer-dialog:not(.layui-layer-msg) .layui-layer-btn1').click()
        assert not any(c[0] == 'DELETE' for c in calls)
        total = 41
        await page.locator('#taskSearch').click()
        await expect(page.locator('#taskPager .layui-laypage-skip')).to_be_visible()
        await page.locator('#taskPager a[data-page="2"]').first.click()
        await expect(page.locator('#taskPager .layui-laypage-curr em').last).to_have_text('2')
        total = 3
        await page.locator('#taskReset').click()
        fail = True
        await page.locator('#taskSearch').click()
        await expect(page.locator('#taskBody')).to_contain_text('加载失败')
        await page.locator('#taskSearch').click()
        await expect(page.locator('#taskBody tr.task-row')).to_have_count(3)
        await page.locator('#taskKeyword').fill('不存在')
        await page.locator('#taskSearch').click()
        await expect(page.locator('#taskBody')).to_contain_text('暂无定时任务')
        await page.locator('#taskReset').click()
        for width in (390, 320):
            await page.set_viewport_size(dict(width=width, height=844))
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            await page.screenshot(path=str(OUTPUT / f'mobile-{width}.png'), full_page=True)
            await page.locator('.admin-table-wrap').evaluate('el => el.scrollLeft = el.scrollWidth')
            await page.locator('.task-row-menu summary').last.click()
            await page.locator('button[data-act="del"]').last.click()
            await page.locator('.layui-layer-dialog:not(.layui-layer-msg) .layui-layer-btn1').click()
            await page.locator('#taskAdd').click()
            box = await page.locator('.layui-layer:has(.task-form)').bounding_box()
            assert box['x'] >= 0 and box['x'] + box['width'] <= width
            await page.locator('.layui-layer:has(.task-form) .layui-layer-close').click()
        assert not errors, errors
        await browser.close()
    print('PASS tasks UI: menus/keyboard, filters, toggle, run/edit/create/logs, safe delete cancellation, pagination, errors/empty, 390/320px; all writes mocked')


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
