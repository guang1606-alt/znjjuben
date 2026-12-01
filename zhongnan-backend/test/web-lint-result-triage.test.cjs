'use strict';
/**
 * v2.704 剧本体检结果分层：五组逐条平铺 → 「先修这几条 + 其余按维度折叠」
 *
 * 真实缺口：/api/craft/lint 回包是 5 个维度组、每组 N 条问题。旧渲染把「分数行 + 五组 + 每组的全部
 * 条目」依次铺在同一列里，条数一多（一集 30+ 条很常见）就变成几屏等宽的 P0/P1/P2 文字墙：
 * 作者第一眼无法判断先改哪条，真正的 P0 可能夹在第三组的中段；P2 建议与 P0 硬伤视觉权重完全相同。
 *
 * 修复口径（只分层，不另造判断）：严重度沿用引擎已有的 level 字段——
 *   · P0 全局提到「先修这几条」（最多 3 条），没有 P0 时由 P1 顶上；
 *   · 其余条目按维度分组，折进「其余 N 条 · 按维度查看」，默认收起、一键展开；
 *   · 一条 P0/P1 都没有（全是 P2 建议）时明细默认展开，不让用户多按一次；
 *   · 每组保留维度分与 P0/P1/P2 计数，折叠后仍能看出哪一组最弱。
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');
const lintSource = fs.readFileSync(path.join(ROOT, 'web', 'lint-view.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'web', 'styles.css'), 'utf8');
const ast = ts.createSourceFile('lint-view.js', lintSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function extract(name) {
  let found = null;
  (function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.name.text === name) found = node.getText(ast);
    ts.forEachChild(node, visit);
  })(ast);
  return found;
}

function setup() {
  const context = { console };
  vm.createContext(context);
  const code = extract('triageLintResult');
  assert.ok(code, 'lint-view.js 缺少函数 triageLintResult（体检结果分层被删/改名，需同步本测试）');
  vm.runInContext(code, context);
  return context;
}

const G = (name, avg, issues) => ({ name, avg, issues });
const I = (level, dim, advice) => ({ level, dim, advice });

describe('v2.704 剧本体检结果分层', { concurrency: 1 }, () => {
  it('① 结构契约：结果区有「先修」区与默认收起的按维度明细，按钮带无障碍关联', () => {
    assert.match(lintSource, /class="lint-priority"/, '缺少「先修这几条」区');
    assert.match(lintSource, /data-lint-rest-toggle/, '缺少「其余按维度查看」折叠按钮');
    assert.match(lintSource, /aria-expanded="\$\{[^}]*'true'\s*:\s*'false'\}"/, '折叠按钮的 aria-expanded 必须随开合状态变化');
    assert.match(lintSource, /aria-controls="lintRestList"/, '折叠按钮须用 aria-controls 关联明细');
    assert.match(lintSource, /id="lintRestList"/, '缺少明细列表容器');
    assert.match(lintSource, /lint-rest-list\$\{[^}]*' collapsed'\}/, '有 P0/P1 时明细默认收起（collapsed）');
    assert.match(lintSource, /class="lint-group"/, '明细必须按维度分组，不能重新平铺成一列');
    assert.match(lintSource, /triageLintResult\(/, 'renderLint 必须调用 triageLintResult');
  });

  it('② P0 先上桌（最多 3 条），并不从明细里消失：剩余条目按维度归组', () => {
    const c = setup();
    const r = c.triageLintResult([
      G('人物原型', 70, [I('P2', '动机', '补动机'), I('P0', '人物逻辑', '行为跳变')]),
      G('情绪兑付', 60, [I('P1', '情绪线', '第3集空转')]),
      G('网文钩子', 55, [I('P0', '断章', '结尾无钩')]),
    ]);
    assert.deepStrictEqual(Array.from(r.core, (x) => x.dim), ['人物逻辑', '断章'], 'P0 必须被提到最前');
    assert.strictEqual(r.coreLevel, 'P0');
    assert.strictEqual(r.coreTotal, 2);
    assert.strictEqual(r.restCount, 2, 'P0 上桌后不能从明细里消失：剩余的 P2/P1 各 1 条');
    const totalIssues = r.groups.reduce((n, g) => n + g.issues.length, 0);
    assert.strictEqual(totalIssues, r.restCount, '归组后条数必须守恒');
    assert.ok(r.groups.every((g) => g.issues.length > 0), '空组不能留下空壳');
  });

  it('③ P0 超过 3 条时只上桌 3 条，其余同级硬伤明确告知「还有几条」', () => {
    const c = setup();
    const many = [];
    for (let i = 0; i < 5; i++) many.push(I('P0', '硬伤' + i, '改法' + i));
    const r = c.triageLintResult([G('叙事逻辑', 40, many)]);
    assert.strictEqual(r.core.length, 3, '首屏最多 3 条，避免换一种方式继续铺满');
    assert.strictEqual(r.coreTotal, 5);
    assert.strictEqual(r.restCount, 2, '剩余 2 条 P0 必须留在明细里');
    assert.strictEqual(r.groups[0].issues.length, 2);
  });

  it('④ 没有 P0 时由 P1 顶上；只有 P2 建议时首屏不顶条目、明细默认展开', () => {
    const c = setup();
    const p1 = c.triageLintResult([
      G('改稿尺子', 66, [I('P1', '冲突', '冲突前置'), I('P2', '节奏', '删一场')]),
    ]);
    assert.deepStrictEqual(Array.from(p1.core, (x) => x.dim), ['冲突']);
    assert.strictEqual(p1.coreLevel, 'P1');
    const p2 = c.triageLintResult([
      G('改稿尺子', 80, [I('P2', '节奏', '删一场'), I('P2', '台词', '口语化')]),
    ]);
    assert.strictEqual(p2.core.length, 0, '全是建议时不占首屏');
    assert.strictEqual(p2.expandRest, true, '全是建议时明细默认展开，不能让用户多点一次');
    assert.strictEqual(p2.restCount, 2);
    const none = c.triageLintResult([]);
    assert.strictEqual(none.core.length, 0);
    assert.strictEqual(none.restCount, 0);
    assert.strictEqual(none.expandRest, false, '没有任何条目时不该出现空明细');
  });

  it('⑤ 严重度顺序与组内原有顺序：核心区按组序，明细组内仍按 P0→P2', () => {
    const c = setup();
    const r = c.triageLintResult([
      G('甲', 70, [I('P2', '甲-建议', 'x')]),
      G('乙', 50, [I('P0', '乙-硬伤', 'y'), I('P2', '乙-建议', 'z'), I('P1', '乙-需修', 'w')]),
    ]);
    assert.deepStrictEqual(Array.from(r.core, (x) => x.dim), ['乙-硬伤']);
    const yi = r.groups.find((g) => g.name === '乙');
    assert.deepStrictEqual(Array.from(yi.issues, (x) => x.level), ['P2', 'P1'], '明细保留引擎产出的原顺序，渲染层再排序（sortByLevel）');
    assert.strictEqual(yi.avg, 50, '组维度分要带进明细头');
  });

  it('⑥ 样式与文案契约：令牌配色、窄屏单列、降动效守卫、中文+英文文案', () => {
    const start = css.indexOf('/* v2.704 结果分层');
    assert.ok(start >= 0, 'styles.css 缺少 v2.704 结果分层样式块');
    const seg = css.slice(start, start + 5000);
    assert.doesNotMatch(seg.split('@media')[0], /#[0-9a-fA-F]{3,8}\b/, '配色必须引用主题令牌，不写死色值');
    assert.match(seg, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/, '展开动画必须挂在 no-preference 下');
    assert.match(seg, /@media\s*\(max-width:\s*560px\)/, '窄屏需单独收紧');
    for (const zh of ['先修这几条', '其余', '按维度查看', '收起明细']) {
      assert.ok(lintSource.includes(zh), `lint-view.js 缺少中文文案「${zh}」`);
    }
    for (const en of ['Fix these first', 'browse by dimension', 'Collapse']) {
      assert.ok(lintSource.includes(en), `lint-view.js 缺少英文文案「${en}」`);
    }
  });
});
