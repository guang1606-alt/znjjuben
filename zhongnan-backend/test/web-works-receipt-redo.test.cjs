'use strict';
/**
 * v2.704 作品卡「有回执」角标 + 回执直接变成下一单的起点
 *
 * 真实缺口一：v2.703 把创作回执补进了作品详情，但列表卡片没有任何标记。用户有 20 个项目时，
 * 想知道「哪些当初交过一段可复盘的创意」只能逐个点开——而回执恰恰是改本时最该先看的东西。
 *
 * 真实缺口二：回执只能看不能接着用。出本跑偏的常见动作是「照着回执改一版重新出本」，
 * 旧路径要手写复制 → 切创作台 → 选模式 → 粘贴，四步里任何一步都可能把原项目当成续写目标。
 *
 * 修复口径：
 *   · 列表卡用列表摘要已有的 hasBrief / hasModeInput / hasAdaptDraft 出「有回执」角标；
 *   · 详情回执条加「以这份回执再创作」：先清 draftProject（新开一单，绝不动原项目），
 *     再按项目模式（历史模式走 projectContinuationMode 映射）切创作台并预填简报；
 *   · 创作台里已有别的简报时不静默覆盖，先确认；回执本身就是那段文本时直接跳过确认。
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
const i18n = fs.readFileSync(path.join(ROOT, 'web', 'i18n.js'), 'utf8');
const ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function extract(name) {
  let found = null;
  (function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.name.text === name) found = node.getText(ast);
    ts.forEachChild(node, visit);
  })(ast);
  return found;
}
function extractConst(name) {
  let found = null;
  (function visit(node) {
    if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        if (d.name && d.name.text === name) found = node.getText(ast);
      }
    }
    ts.forEachChild(node, visit);
  })(ast);
  return found;
}

function makeDom(initial = {}) {
  const nodes = new Map();
  function el(id) {
    const set = new Set();
    const node = {
      id, value: Object.prototype.hasOwnProperty.call(initial, id) ? initial[id] : '',
      textContent: '', innerHTML: '', focused: false,
      classList: { contains: (n) => set.has(n), add: (...ns) => ns.forEach((n) => set.add(n)), remove: (...ns) => ns.forEach((n) => set.delete(n)), toggle(n, force) { const on = force === undefined ? !set.has(n) : !!force; if (on) set.add(n); else set.delete(n); return on; } },
      setAttribute() {}, getAttribute() { return null; },
      focus() { this.focused = true; }, onclick: null,
    };
    nodes.set(id, node);
    return node;
  }
  return { nodes, el };
}

const FUNCS = ['personaBriefText', 'duelBriefText', 'multiverseBriefText', 'worksReceiptBrief', 'projectContinuationMode', 'projectHasReceipt', 'receiptRedoPlan', 'redoFromReceipt'];

function setup(extra = {}) {
  const dom = makeDom(extra.initial || {});
  for (const id of ['modeBrief', 'worksReceiptRedo']) dom.el(id);
  const calls = { switchView: [], renderModes: 0, syncModeBrief: 0, confirm: 0, says: [], api: 0 };
  const state = { draftProject: { id: 'old' } };
  const context = {
    lang: 'zh',
    console,
    $: (id) => dom.nodes.get(id) || null,
    t: (k) => k,
    MODE_BRIEF: { spark: {}, persona: {}, duel: {}, multiverse: {}, tag: {}, auto: {} },
    tagEnLabel: (s) => 'EN:' + s,
    selectedMode: 'auto',
    selectedTrack: 'material_rewrite',
    get draftProject() { return state.draftProject; },
    clearDraftProject() { state.draftProject = null; },
    switchView(v) { calls.switchView.push(v); },
    renderModes() { calls.renderModes++; },
    syncModeBrief() { calls.syncModeBrief++; },
    uiConfirm: async () => { calls.confirm++; return extra.confirmAnswer !== false; },
    xnSay: (m) => calls.says.push(m),
    toastInfo() {},
    Api: { request: async () => { calls.api++; return {}; }, jsonOrThrow: async () => ({}) },
    ...extra.sandbox,
  };
  if (extra.initial) {
    for (const [id, v] of Object.entries(extra.initial)) {
      if (!dom.nodes.has(id)) dom.el(id);
      dom.nodes.get(id).value = v;
    }
  }
  vm.createContext(context);
  const synth = extractConst('SYNTH_RECEIPT_MODES');
  assert.ok(synth, 'app.js 缺少常量 SYNTH_RECEIPT_MODES');
  vm.runInContext(synth, context);
  for (const name of FUNCS) {
    const code = extract(name);
    assert.ok(code, `app.js 缺少函数 ${name}（本轮契约函数被删/改名，需同步本测试）`);
    vm.runInContext(code, context);
  }
  return { c: context, dom, calls };
}

describe('v2.704 作品卡回执角标与二次创作预填', { concurrency: 1 }, () => {
  it('① 结构契约：详情回执条有「以这份回执再创作」，并接在 renderWorksReceipt 上', () => {
    assert.match(html, /id="worksReceiptRedo"/, 'index.html 缺少回执再创作按钮');
    assert.match(html, /id="worksReceiptRedo"[^>]*data-i="briefReceiptRedo"/, '按钮文案必须走 i18n');
    const rr = extract('renderWorksReceipt');
    assert.match(rr, /worksReceiptRedo/, 'renderWorksReceipt 必须绑定再创作按钮');
    assert.match(rr, /redoFromReceipt\(/, '按钮点击必须真的进入预填流程，不能只换文案');
  });

  it('② projectHasReceipt：列表摘要字段优先，旧项目用 bible 兜底，空项目不亮角标', () => {
    const { c } = setup();
    assert.strictEqual(c.projectHasReceipt({ hasBrief: true }), true);
    assert.strictEqual(c.projectHasReceipt({ hasModeInput: true }), true);
    assert.strictEqual(c.projectHasReceipt({ hasAdaptDraft: true }), true);
    assert.strictEqual(c.projectHasReceipt({ bible: { brief: '一段创意' } }), true, '旧项目没有摘要字段时要看落库原文');
    assert.strictEqual(c.projectHasReceipt({ bible: { modeInput: { persona: {} } } }), true);
    assert.strictEqual(c.projectHasReceipt({ bible: { brief: '   ' } }), false, '空白简报不算回执');
    assert.strictEqual(c.projectHasReceipt({ tags: ['都市'] }), false, '仅标签不算「有回执」，否则几乎每张卡都亮角标');
    assert.strictEqual(c.projectHasReceipt(null), false);
    assert.strictEqual(c.projectHasReceipt({}), false);
  });

  it('③ receiptRedoPlan：模式走续写映射、空回执返回 null、已有简报才要求确认', () => {
    const { c } = setup();
    const adapt = c.receiptRedoPlan({ mode: 'adapt', track: 'material_rewrite', bible: { brief: '把小说改成短剧' } }, '');
    assert.strictEqual(adapt.mode, 'spark', '历史改编模式要映射到灵感式，不能把项目写坏');
    assert.strictEqual(adapt.track, 'material_rewrite');
    assert.strictEqual(adapt.text, '把小说改成短剧');
    assert.strictEqual(adapt.needsConfirm, false);
    const persona = c.receiptRedoPlan({ mode: 'persona', bible: { modeInput: { persona: { identity: '夜班护士' } } } }, '');
    assert.strictEqual(persona.mode, 'persona');
    assert.match(persona.text, /夜班护士/);
    assert.strictEqual(c.receiptRedoPlan({ mode: 'spark' }, ''), null, '没有回执就什么都不做');
    const occupied = c.receiptRedoPlan({ mode: 'spark', bible: { brief: '回执原文' } }, '我自己新写的想法');
    assert.strictEqual(occupied.needsConfirm, true, '不能静默覆盖用户已经写下的简报');
    const same = c.receiptRedoPlan({ mode: 'spark', bible: { brief: '回执原文' } }, '回执原文');
    assert.strictEqual(same.needsConfirm, false, '内容本来就一样就不必再确认一次');
  });

  it('④ redoFromReceipt：新开一单（清 draftProject）、切创作台、按项目模式预填，且不碰原项目', async () => {
    const { c, dom, calls } = setup();
    const project = { id: 'p1', title: '旧项目', mode: 'duel', bible: { brief: '两个教练的对撞' } };
    await c.redoFromReceipt(project);
    assert.strictEqual(c.draftProject, null, '必须新开一单，不能把原项目当续写目标');
    assert.deepStrictEqual(calls.switchView, ['studio']);
    assert.strictEqual(calls.renderModes, 1);
    assert.strictEqual(c.selectedMode, 'duel', '按项目模式进创作台');
    assert.strictEqual(dom.nodes.get('modeBrief').value, '两个教练的对撞', '回执原文要预填进简报');
    assert.strictEqual(dom.nodes.get('modeBrief').focused, true);
    assert.strictEqual(calls.confirm, 0, '创作台简报为空时不需要确认');
    assert.strictEqual(calls.api, 0, '预填是纯前端动作，不该产生任何写请求');
    assert.ok(calls.says.length >= 1, '要有提示说明这是新开的一单');
  });

  it('⑤ redoFromReceipt：已有简报时先确认，拒绝则原样保留；空回执什么都不做', async () => {
    const blocked = setup({ initial: { modeBrief: '我自己新写的想法' }, confirmAnswer: false });
    await blocked.c.redoFromReceipt({ id: 'p1', mode: 'spark', bible: { brief: '回执原文' } });
    assert.strictEqual(blocked.calls.confirm, 1);
    assert.strictEqual(blocked.dom.nodes.get('modeBrief').value, '我自己新写的想法', '用户拒绝时必须原样保留');
    assert.strictEqual(blocked.c.draftProject.id, 'old', '拒绝后不能清掉续写上下文');
    assert.deepStrictEqual(blocked.calls.switchView, [], '拒绝后不该跳走');

    const accepts = setup({ initial: { modeBrief: '我自己新写的想法' }, confirmAnswer: true });
    await accepts.c.redoFromReceipt({ id: 'p1', mode: 'spark', bible: { brief: '回执原文' } });
    assert.strictEqual(accepts.calls.confirm, 1);
    assert.strictEqual(accepts.dom.nodes.get('modeBrief').value, '回执原文');

    const empty = setup({ initial: { modeBrief: '保留我' } });
    await empty.c.redoFromReceipt({ id: 'p1', mode: 'spark' });
    assert.strictEqual(empty.calls.confirm, 0, '没有回执时不该弹确认');
    assert.deepStrictEqual(empty.calls.switchView, [], '没有回执时不该跳转');
    assert.strictEqual(empty.dom.nodes.get('modeBrief').value, '保留我');
  });

  it('⑥ 作品卡角标：卡片渲染接 projectHasReceipt，文案与样式中英齐备且走令牌', () => {
    const loadWorks = extract('loadWorks');
    assert.match(loadWorks, /projectHasReceipt\(p\)/, '作品卡必须按回执来源决定是否亮角标');
    assert.match(loadWorks, /worksReceiptBadge/, '角标文案必须走 i18n');
    for (const key of ['worksReceiptBadge', 'briefReceiptRedo', 'briefReceiptRedoDone', 'briefReceiptRedoOverwrite']) {
      const hits = i18n.split(key + ':').length - 1;
      assert.ok(hits >= 2, `i18n.js 中 ${key} 必须中英各一份（当前 ${hits} 处）`);
    }
    const start = css.indexOf('/* v2.704 结果分层');
    assert.ok(start >= 0, 'styles.css 缺少 v2.704 样式块');
    const seg = css.slice(start, start + 5000);
    assert.match(seg, /\.badge-receipt/, '缺少作品卡回执角标样式');
    assert.match(seg, /\.wr-redo/, '缺少回执再创作按钮样式');
    assert.doesNotMatch(seg.split('@media')[0], /#[0-9a-fA-F]{3,8}\b/, '配色必须引用主题令牌');
  });
});
