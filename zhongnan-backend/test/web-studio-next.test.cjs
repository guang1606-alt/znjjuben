'use strict';
/**
 * v2.705 创作台「开工自检」：把各模式散落在表单里的硬门槛，提前收成一张可见清单
 *
 * 真实缺口（扮演第一次用某个模式的作者）：进入「双人对撞」后，侧栏只有剧本类型、集数、引擎，
 * 中间是一堆结构化字段和「生成剧本」按钮；用户不知道到底哪几项不填会被拦，只能点一次生成、
 * 被 toast 打回、再往上找——每试一次都在消耗耐心。品牌/热点/互动分支更隐蔽：必填项在下方面板里，
 * 点了生成才弹红字。反过来，所有字段都填好时界面也没有任何「可以开工」的确认感。
 *
 * 修复口径（清单与真实校验同源，不另造规则）：
 *   · blockers = 点「生成剧本」会被拦下的硬门槛（对齐 startGenerate 的校验分支）；
 *   · tips = 能开工但建议补的项（如双人对撞只填了 A），用更轻的语气，不冒充拦截；
 *   · 点清单条目直接聚焦对应输入框并高亮，不用自己找；
 *   · 模式切换 / 输入变化 / 选标签后实时刷新，语言切换跟随重建。
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'web', 'styles.css'), 'utf8');
const ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function extract(name) {
  let found = null;
  (function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.name.text === name) found = node.getText(ast);
    ts.forEachChild(node, visit);
  })(ast);
  return found;
}

function setup(lang = 'zh') {
  const context = { lang, console };
  vm.createContext(context);
  const code = extract('studioNextState');
  assert.ok(code, 'app.js 缺少函数 studioNextState（开工自检被删/改名，需同步本测试）');
  vm.runInContext(code, context);
  return context;
}

const S = (over) => Object.assign({ brief: '', tags: 0, ivAnswer: '', fields: {}, lines: [] }, over);

describe('v2.705 创作台开工自检', { concurrency: 1 }, () => {
  it('① 标签模式：没标签也没创意才是硬拦；只有创意时给「补标签」建议', () => {
    const c = setup();
    const empty = c.studioNextState('tag', S({}));
    assert.strictEqual(empty.ready, false);
    assert.deepStrictEqual(Array.from(empty.blockers, (b) => b.id), ['@tag']);
    const idea = c.studioNextState('tag', S({ brief: '被顶替名额的女医生回乡逆袭' }));
    assert.strictEqual(idea.ready, true, '只写一句创意时 generate 也会放行，清单不能比真实校验更严');
    assert.deepStrictEqual(Array.from(idea.tips, (x) => x.id), ['@tag'], '不拦，但要提醒补标签');
    const tagged = c.studioNextState('tag', S({ tags: 2 }));
    assert.strictEqual(tagged.ready, true);
    assert.strictEqual(tagged.tips.length, 0);
  });

  it('② 热点模式：名称与热点核心是真门槛（对齐 trendBriefPayload 的长度校验）', () => {
    const c = setup();
    const half = c.studioNextState('hot', S({ fields: { tbName: '短剧', tbHeat: '' } }));
    assert.strictEqual(half.ready, false);
    assert.deepStrictEqual(Array.from(half.blockers, (b) => b.id), ['tbHeat']);
    const short = c.studioNextState('hot', S({ fields: { tbName: '短', tbHeat: '一个热点' } }));
    assert.deepStrictEqual(Array.from(short.blockers, (b) => b.id), ['tbName'], '1 个字的热点名同样会被拦');
    const ok = c.studioNextState('hot', S({ fields: { tbName: '短剧', tbHeat: '全员恶人反转' } }));
    assert.strictEqual(ok.ready, true);
    assert.strictEqual(ok.tips.length, 0);
  });

  it('③ 剧情软广 / 互动分支：品牌与卖点、主线与选择点缺一不可', () => {
    const c = setup();
    const brand = c.studioNextState('softad', S({ fields: { bbBrand: '山野茶' } }));
    assert.deepStrictEqual(Array.from(brand.blockers, (b) => b.id), ['bbSelling']);
    const branch = c.studioNextState('interactive', S({ fields: { brMain: '女主回乡', brChoice: '' } }));
    assert.deepStrictEqual(Array.from(branch.blockers, (b) => b.id), ['brChoice']);
    const branchOk = c.studioNextState('interactive', S({ fields: { brMain: '女主回乡', brChoice: '是否认亲' } }));
    assert.strictEqual(branchOk.ready, true);
  });

  it('④ 双人对撞：填了任意一方即可开工，另一方降级为「建议」而不是拦截', () => {
    const c = setup();
    const none = c.studioNextState('duel', S({}));
    assert.strictEqual(none.ready, false);
    assert.deepStrictEqual(Array.from(none.blockers, (b) => b.id), ['duelAIdentity'], '一方都没写时指向第一处可填字段');
    const aOnly = c.studioNextState('duel', S({ fields: { duelAIdentity: '刚拿到融资的 CEO' } }));
    assert.strictEqual(aOnly.ready, true, 'structuredModeBrief 只看是否有些字段，清单必须同口径');
    assert.ok(aOnly.tips.some((x) => x.id === 'duelBIdentity'), 'B 方未写应进建议，不能静默');
    assert.ok(aOnly.tips.some((x) => x.id === 'duelALine'));
  });

  it('⑤ 第一人称 / 世界线：门槛同 structuredModeBrief，缺项给可点击建议', () => {
    const c = setup();
    const persona = c.studioNextState('persona', S({}));
    assert.deepStrictEqual(Array.from(persona.blockers, (b) => b.id), ['personaIdentity']);
    const fearOnly = c.studioNextState('persona', S({ fields: { personaFear: '被认出来' } }));
    assert.strictEqual(fearOnly.ready, true);
    assert.ok(fearOnly.tips.some((x) => x.id === 'personaIdentity'));
    const mv = c.studioNextState('multiverse', S({ lines: [{ route: '' }] }));
    assert.deepStrictEqual(Array.from(mv.blockers, (b) => b.id), ['mvChoice']);
    const mvLine = c.studioNextState('multiverse', S({ lines: [{ route: '她选择沉默' }] }));
    assert.strictEqual(mvLine.ready, true, '只填了一条世界线也能开工（合成器不会返回空简报）');
  });

  it('⑥ 普通简报模式：一句话即就绪；英文界面输出英文标签', () => {
    const c = setup();
    const empty = c.studioNextState('spark', S({}));
    assert.deepStrictEqual(Array.from(empty.blockers, (b) => b.id), ['modeBrief']);
    const ok = c.studioNextState('auto', S({ brief: '做个 30 秒抖音口播' }));
    assert.strictEqual(ok.ready, true);
    assert.deepStrictEqual(Array.from(ok.blockers), []);
    const en = setup('en');
    const enEmpty = en.studioNextState('spark', S({}));
    assert.match(enEmpty.blockers[0].label, /idea/i, '英文界面下清单必须是英文');
    assert.doesNotMatch(enEmpty.blockers[0].label, /[\u4e00-\u9fa5]/, '英文界面不得混入中文');
  });

  it('⑦ 纯函数无副作用：同一输入重复求值结果一致', () => {
    const c = setup();
    const input = S({ fields: { tbName: '短剧', tbHeat: '反转' } });
    assert.deepStrictEqual(c.studioNextState('hot', input), c.studioNextState('hot', input));
  });

  it('⑧ 接线契约：二级界面注入自检条，返回网格时收回，输入变化实时刷新', () => {
    assert.match(html, /id="studioNextBar"/, 'index.html 缺少开工自检条容器');
    assert.match(html, /data-i="studioNextTitle"|开工自检/, '自检条需要有可读标题');
    const show = extract('showModeDetail');
    assert.match(show, /studioNextBar/, 'showModeDetail 必须把自检条移进二级界面');
    assert.match(show, /insertBefore\(sn, main\.firstChild\)/, '自检条必须置顶为第一个子节点，否则会被表单淹没在首屏之外');
    assert.match(show, /syncStudioNext\(\)/, '进入模式时必须渲染一次自检');
    const back = extract('backToGrid');
    assert.match(back, /studioNextBar/, '返回网格必须收回自检条，避免残留到一级界面');
    assert.match(source, /addEventListener\('input', bump\)/, '输入变化必须触发自检刷新');
    assert.match(source, /addEventListener\('change', bump\)/, '下拉/复选变化必须触发自检刷新');
    assert.match(source, /data-sn-focus/, '清单条目必须可点击聚焦对应输入框');
  });

  it('⑨ 样式契约：令牌配色、逐条入场错峰、窄屏、降动效守卫', () => {
    const start = css.indexOf('/* v2.705 开工自检');
    assert.ok(start >= 0, 'styles.css 缺少 v2.705 开工自检样式块');
    const seg = css.slice(start, start + 4200);
    assert.match(seg, /\.studio-next/, '缺少自检条样式');
    assert.match(seg, /--sn-i/, '清单条目需要错峰入场的变量');
    assert.match(seg, /animation-delay/, '错峰入场必须有 animation-delay');
    assert.match(seg, /@media\s*\(max-width:\s*560px\)/, '窄屏需要收紧');
    assert.match(seg, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, '必须提供降动效分支');
    assert.doesNotMatch(seg.split('@media')[0], /#[0-9a-fA-F]{3,8}\b/, '配色必须引用主题令牌，不写死色值');
  });
});
