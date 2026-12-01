'use strict';
/**
 * v2.703 创作回执落库（POST /api/generate/projects → bible.brief）
 *
 * 背景：回执此前只存在于本次生成的会话内存里，刷新或从作品库重开旧项目就消失。
 * 修复：立项时把最终简报随项目落库，作品详情可随时取回核对；但落库必须守住上限、
 * 空白简报不落库（避免列表/详情里出现一条空回执），也不能影响 auto 模式的意图路由。
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
process.env.JWT_ACCESS_SECRET = 'proj-brief-secret';
process.env.JWT_REFRESH_SECRET = 'proj-brief-refresh';
require('../dist/lib/model-proxy.js').__setProviderSource(async () => ({ providers: [], routing: {} }));
const { createApp } = require('../dist/server/app.js');
const { createGenerateRouter } = require('../dist/routes/generate.js');
const { signAccess } = require('../dist/lib/auth.js');
const { createMemoryPrisma } = require('./helpers/memory-prisma.cjs');

const mem = createMemoryPrisma();
const app = createApp({ generate: createGenerateRouter(mem) });
let base;
const server = app.listen(0);
before(() => new Promise((res) => server.once('listening', () => { base = `http://127.0.0.1:${server.address().port}`; res(); })));
after(async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); await require('../dist/lib/prisma.js').prisma.$disconnect().catch(() => {}); });

mem._seedUser({ id: 'u_brief', level: 'PRO', balance: 0 });

const auth = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${signAccess({ sub: 'u_brief', level: 'PRO' })}` });
const post = (body) => fetch(base + '/api/generate/projects', { method: 'POST', headers: auth(), body: JSON.stringify(body) });
const detail = (id) => fetch(base + '/api/generate/projects/' + encodeURIComponent(id), { headers: auth() });

describe('v2.703 立项简报落库（创作回执）', { concurrency: 1 }, () => {
  it('简报随项目落库，作品详情可取回原文', async () => {
    const brief = '标签组合：都市、逆袭\n一句话创意：外卖员被夺走一切后复仇';
    const r = await post({ title: '回执项目', mode: 'tag', tags: ['都市'], brief });
    assert.strictEqual(r.status, 200);
    const p = await r.json();
    assert.ok(p.id);
    const d = await (await detail(p.id)).json();
    assert.strictEqual(d.bible.brief, brief, '详情必须原样返回立项简报');
  });

  it('空白简报不落库：不产生一条空回执', async () => {
    const p = await (await post({ title: '空白简报', mode: 'tag', brief: '   \n  ' })).json();
    const d = await (await detail(p.id)).json();
    assert.strictEqual(d.bible?.brief, undefined, '空白简报不得写进 bible');
  });

  it('超长简报在 schema 层拦截：不撑爆项目行', async () => {
    const ok = await post({ title: '上限内', mode: 'tag', brief: 'A'.repeat(8000) });
    assert.strictEqual(ok.status, 200);
    const d = await (await detail((await ok.json()).id)).json();
    assert.strictEqual(d.bible.brief.length, 8000, '8000 字上限内必须完整保留');
    const bad = await post({ title: '超上限', mode: 'tag', brief: 'A'.repeat(8001) });
    assert.strictEqual(bad.status, 400, '超出 8000 字直接 400，不静默截断成半句话');
  });

  it('auto 模式：简报既参与意图路由，也随项目留存', async () => {
    const brief = '我想写一个卧底警察潜伏在黑帮十年的故事';
    const r = await post({ title: '自动路由', mode: 'auto', brief });
    assert.strictEqual(r.status, 200);
    const p = await r.json();
    assert.ok(p.autoRouted, 'auto 模式必须回传路由结果');
    const d = await (await detail(p.id)).json();
    assert.strictEqual(d.bible.brief, brief);
    assert.strictEqual(d.mode, p.autoRouted.mode, '路由后的模式与落库简报同一次请求，不得各说各的');
  });
});
