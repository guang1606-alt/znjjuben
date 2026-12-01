'use strict';
/**
 * v2.704 作品详情「全本质量诊断」结果分层：优先修改清单平铺 → 「先改前 3 条 + 其余折叠」
 *
 * 真实缺口：diagnoseFull 的 topFixes 最多 12 条，作品详情把它们逐张平铺在六维条形图下面。
 * 12 张等宽卡片里，P0 与 P2 只靠左边 3px 色条区分，首屏下面几屏全是「让小南优化这处」按钮；
 * 回访老作品时，作者要滚很久才能看到质检汇总，也不知道清单到底还有几条。
 *
 * 修复口径：沿用后端已按严重度排好序的 topFixes——
 *   · P0 全部（最多 3 条）直接展开；没有 P0 时由 P1 补位；
 *   · 其余条目折进原生 <details>（无脚本也能开合，读屏语义天然正确），默认收起；
 *   · 全是 P2 建议时 <details open>，不做无意义的第二次点击；
 *   · data-fix-idx 必须保留后端原序号，否则「让小南优化这处」会改错条目。
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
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

function setup() {
  const context = {
    lang: 'zh',
    console,
    escapeHtml: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    isStaffAcct: () => false,
  };
  vm.createContext(context);
  const dim = extractConst('dimEn');
  assert.ok(dim, 'app.js 缺少常量 dimEn（诊断维度英文表被删/改名）');
  vm.runInContext(dim, context);
  for (const name of ['diagColor', 'buildDiagnosisHtml']) {
    const code = extract(name);
    assert.ok(code, `app.js 缺少函数 ${name}（本轮契约函数被删/改名，需同步本测试）`);
    vm.runInContext(code, context);
  }
  return context;
}

const F = (level, dimLabel, advice) => ({ level, dimLabel, advice });

describe('v2.704 作品详情诊断结果分层', { concurrency: 1 }, () => {
  it('① 结构契约：优先清单用原生 details 折叠，折叠条说明剩余条数', () => {
    assert.match(source, /<details class="diag-fix-rest"/, '缺少「其余修改」折叠容器');
    assert.match(source, /<summary>/, '折叠必须有可点击的 summary');
    assert.match(source, /其余 \$\{rest\.length\} 条修改/, '折叠条要写明还有几条');
    assert.match(source, /Other \$\{rest\.length\} fixes/, '英文折叠条同样要写明条数');
  });

  it('② P0 全上桌（最多 3 条），其余折叠且保留后端原序号', () => {
    const c = setup();
    const { fixHtml } = c.buildDiagnosisHtml({
      groups: [{ label: '人物', score: 72 }],
      topFixes: [F('P0', '人物', 'A'), F('P0', '剧情', 'B'), F('P0', '台词', 'C'), F('P0', '市场', 'D'), F('P1', '格式', 'E')],
    });
    const head = fixHtml.slice(0, fixHtml.indexOf('<details'));
    assert.strictEqual((head.match(/class="diag-fix /g) || []).length, 3, '首屏最多 3 条，不能换一种方式继续铺满');
    for (const i of [0, 1, 2]) assert.ok(head.includes(`data-fix-idx="${i}"`), `首屏必须保留原序号 ${i}`);
    assert.match(fixHtml, /data-fix-idx="3"/, '折叠区第一条必须仍是原序号 3，点击才能改对');
    assert.match(fixHtml, /data-fix-idx="4"/);
    assert.doesNotMatch(fixHtml, /<details class="diag-fix-rest" open/, '有 P0 时折叠区默认收起');
  });

  it('③ 没有 P0 时由 P1 补位；只有 P2 建议时折叠区默认展开', () => {
    const c = setup();
    const { fixHtml: p1 } = c.buildDiagnosisHtml({
      groups: [],
      topFixes: [F('P1', '剧情', 'A'), F('P1', '台词', 'B'), F('P1', '人物', 'C'), F('P1', '市场', 'D')],
    });
    assert.strictEqual((p1.slice(0, p1.indexOf('<details')).match(/class="diag-fix /g) || []).length, 3, 'P1 也只能占 3 条');
    const { fixHtml: p2 } = c.buildDiagnosisHtml({ groups: [], topFixes: [F('P2', '节奏', 'A'), F('P2', '台词', 'B')] });
    assert.match(p2, /<details class="diag-fix-rest" open/, '全是建议时明细默认展开');
    assert.ok(p2.indexOf('<details') < p2.indexOf('data-fix-idx="0"'), '全是建议时条目都在展开的 details 里');
  });

  it('④ 无硬伤时不出折叠壳，维持原来的「未发现明显硬伤」结论', () => {
    const c = setup();
    const { fixHtml } = c.buildDiagnosisHtml({ groups: [], topFixes: [] });
    assert.doesNotMatch(fixHtml, /<details/, '无条目时不能留空折叠壳');
    assert.match(fixHtml, /未发现明显硬伤/);
    c.lang = 'en';
    const en = c.buildDiagnosisHtml({ groups: [], topFixes: [] }).fixHtml;
    assert.match(en, /No major issues found/);
  });

  it('⑤ 文案与样式契约：折叠条中英双语，样式走令牌、窄屏收紧、降动效守卫', () => {
    const start = css.indexOf('/* v2.704 结果分层');
    assert.ok(start >= 0, 'styles.css 缺少 v2.704 结果分层样式块');
    const seg = css.slice(start, start + 5000);
    assert.match(seg, /\.diag-fix-rest/, '缺少诊断折叠容器样式');
    assert.doesNotMatch(seg.split('@media')[0], /#[0-9a-fA-F]{3,8}\b/, '配色必须引用主题令牌，不写死色值');
    assert.match(seg, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/, '展开动画必须挂在 no-preference 下');
    assert.match(seg, /@media\s*\(max-width:\s*560px\)/, '窄屏需单独收紧');
  });
});
