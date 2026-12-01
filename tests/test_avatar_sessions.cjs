// Run with: node tests/test_avatar_sessions.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../app/static/js/avatar.js'), 'utf8')
    .replace('    if (document.readyState === "loading") {',
        '    window.sessions = {requestAvatarReply, select: agent => { selectedAgent = agent; }};\n    if (document.readyState === "loading") {');

function openAvatar(responses) {
    const requests = [];
    const sandbox = {
        window: { crypto: webcrypto },
        document: {
            readyState: 'loading', addEventListener() {}, cookie: '_xsrf=test-token',
            querySelector() { return null; },
            getElementById() { return { querySelector() { return null; }, appendChild() {}, scrollHeight: 0, clientHeight: 0 }; },
            createElement() { return { appendChild() {} }; }
        },
        localStorage: { getItem() { return null; } },
        fetch: async (url, options) => {
            requests.push({ url, ...options, payload: JSON.parse(options.body) });
            const response = responses.shift();
            if (response instanceof Error) throw response;
            return response;
        }
    };
    vm.runInNewContext(source, sandbox);
    return { api: sandbox.window.sessions, requests };
}

function conflict(code) {
    return { status: 409, clone() { return { json: async () => ({ code }) }; } };
}

(async () => {
    const success = { status: 200 };
    const first = openAvatar([success, success]);
    first.api.select({ id: 7 });
    assert.equal(await first.api.requestAvatarReply('你好'), success);
    await first.api.requestAvatarReply('继续');
    const session = first.requests[0].payload.session_id;
    assert.match(session, /^avatar_[a-f0-9]{32}$/);
    assert.equal(first.requests[1].payload.session_id, session, 'follow-ups retain context');
    assert.equal(first.requests[0].payload.employee_id, 7);
    assert.equal(first.requests[0].headers['X-Xsrftoken'], 'test-token');

    const second = openAvatar([success]);
    await second.api.requestAvatarReply('重新打开');
    assert.notEqual(second.requests[0].payload.session_id, session, 'opening avatar starts a new session');

    const archived = openAvatar([conflict('session_archived'), success, success]);
    archived.api.select({ id: 7 });
    assert.equal(await archived.api.requestAvatarReply('归档后提问'), success);
    assert.equal(archived.requests.length, 2);
    assert.notEqual(archived.requests[0].payload.session_id, archived.requests[1].payload.session_id);
    assert.equal(archived.requests[1].payload.message, '归档后提问');
    assert.equal(archived.requests[1].payload.employee_id, 7);
    await archived.api.requestAvatarReply('继续新会话');
    assert.equal(archived.requests[2].payload.session_id, archived.requests[1].payload.session_id);

    const repeated = openAvatar([conflict('session_archived'), conflict('session_archived')]);
    assert.equal((await repeated.api.requestAvatarReply('重试有上限')).status, 409);
    assert.equal(repeated.requests.length, 2);

    const busy = conflict('session_busy');
    const generating = openAvatar([busy]);
    assert.equal(await generating.api.requestAvatarReply('正在生成'), busy);
    assert.equal(generating.requests.length, 1, 'other conflicts must not retry');
    const network = openAvatar([new Error('offline')]);
    await assert.rejects(network.api.requestAvatarReply('网络异常'), /offline/);
    assert.equal(network.requests.length, 1, 'network errors must not retry');
    console.log('Avatar session lifecycle checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
