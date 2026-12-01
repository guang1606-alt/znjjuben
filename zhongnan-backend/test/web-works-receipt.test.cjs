'use strict';
/**
 * v2.703 作品库创作回执：从作品库重开旧项目，也能看到「当初到底把哪段创意交给模型」
 *
 * 真实缺口：v2.701 的创作回执只挂在本次生成的 done 事件上（renderResult → renderBriefReceipt），
 * 内存里的 session.briefText 一刷新就没了；从作品库打开旧项目时，用户能看分集、能续写，
 * 唯独看不到当初的简报——出本跑偏想复盘时只能凭记忆重写，或者干脆重开一单白耗积分。
 *
 * 修复口径：立项简报随项目落库（bible.brief），作品详情打开时补渲染回执；
 * 旧项目没有落库时，用旧数据能重建的都重建（结构化 modeInput / 标签组合 / 改编大纲）。
 * 重建文本与生成时共用同一套合成函数，避免「回执说一套、生成用另一套」。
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

const FUNCS = ['personaBriefText', 'duelBriefText', 'multiverseBriefText', 'structuredModeBrief', 'worksReceiptBrief', 'setWorksReceiptExpanded', 'renderWorksReceipt'];

function makeDom() {
  const nodes = new Map();
  function el(id) {
    const set = new Set(['hidden']);
    const node = {
      id, value: '', textContent: '', innerHTML: '',
      _attrs: {},
      classList: {
        contains: (n) => set.has(n),
        add: (...ns) => ns.forEach((n) => set.add(n)),
        remove: (...ns) => ns.forEach((n) => set.delete(n)),
        toggle(n, force) { const on = force === undefined ? !set.has(n) : !!force; if (on) set.add(n); else set.delete(n); return on; },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
      querySelectorAll: () => [],
      onclick: null,
    };
    nodes.set(id, node);
    return node;
  }
  return { nodes, el };
}

function setup(extra = {}) {
  const dom = makeDom();
  for (const id of ['worksReceipt', 'worksReceiptMode', 'worksReceiptSync', 'worksReceiptBody', 'worksReceiptToggle', 'worksReceiptCopy',
    'personaIdentity', 'personaWant', 'personaFear', 'personaLie', 'duelAIdentity', 'duelAWant', 'duelALine',
    'duelBIdentity', 'duelBWant', 'duelBLine', 'mvChoice', 'mvChoices']) dom.el(id);
  const copied = [];
  const context = {
    lang: 'zh',
    $: (id) => dom.nodes.get(id) || null,
    t: (k) => k,
    window: { I18N: require('../web/i18n.js') },
    I18N: require('../web/i18n.js'),
    tagEnLabel: (s) => 'EN:' + s,
    copy: (s) => copied.push(s),
    flashCopied: (btn) => { btn._copied = true; },
    selectedMode: 'spark',
    console,
    ...extra,
  };
  vm.createContext(context);
  const synth = extractConst('SYNTH_RECEIPT_MODES');
  assert.ok(synth, 'app.js 缺少常量 SYNTH_RECEIPT_MODES（合成回执模式表被删/改名）');
  vm.runInContext(synth, context);
  for (const name of FUNCS) {
    const code = extract(name);
    assert.ok(code, `app.js 缺少函数 ${name}（本轮契约函数被删/改名，需同步本测试）`);
    vm.runInContext(code, context);
  }
  return { c: context, dom, copied };
}

describe('v2.703 作品库创作回执', { concurrency: 1 }, () => {
  it('① 结构契约：详情页有回执容器（默认收起、可复制、可展开），且排在概况之后', () => {
    assert.match(html, /id="worksReceipt"/, 'index.html 缺少作品详情回执容器');
    assert.match(html, /id="worksReceiptBody"/, '缺少回执正文容器');
    assert.match(html, /id="worksReceiptToggle"[^>]*aria-expanded="false"/, '展开按钮必须初始 aria-expanded=false');
    assert.match(html, /aria-controls="worksReceiptBody"/, '展开按钮须用 aria-controls 关联正文');
    assert.match(html, /id="worksReceiptCopy"/, '缺少复制按钮');
    const meta = html.indexOf('id="worksDetailMeta"');
    const box = html.indexOf('id="worksReceipt"');
    const va = html.indexOf('id="worksVaRow"');
    assert.ok(meta >= 0 && box > meta && va > box, '回执应排在概况之后、增值工具行之前（先交代这次交了什么，再给工具）');
    const open = extract('openProject');
    assert.match(open, /renderWorksReceipt\(p\);\s*\n(\s*\/\/[^\n]*\n)*\s*const mayHaveReceipt = .*hasBrief/, '打开作品详情必须先用已有信息渲染回执（不能只在异步详情回来后才渲染）');
    assert.match(open, /if \(!p\.bible && mayHaveReceipt\)/, '没有回执线索的项目不该多打一次详情请求');
    assert.match(open, /api\/generate\/projects\/\$\{encodeURIComponent\(p\.id\)\}/, '列表只回摘要时须按需取详情补回执');
    assert.match(open, /isCurrentProject\(\)/, '异步补取详情后必须校验仍是当前作品，避免把 A 的回执挂到 B 上');
  });

  it('② 生成侧：立项时把最终简报无条件随项目提交（不再只在 auto 模式带 brief）', () => {
    const start = extract('startGenerate');
    assert.doesNotMatch(start, /generationMode === 'auto' \? \{ brief: brief\.trim\(\) \}/, 'brief 不应只随 auto 模式提交');
    assert.match(start, /brief: brief\.trim\(\)\.slice\(0, 8000\)/, '所有模式都要提交简报，并守住 schema 的 8000 上限');
  });

  it('③ 三种结构化输入：重建文本与生成时同源，字段缺失给出「待定」而不是空', () => {
    const { c } = setup();
    const persona = c.personaBriefText({ identity: '夜班护士', want: '守住病人', fear: '再失去一个', lie: '我没事' });
    assert.match(persona, /我是夜班护士/);
    assert.match(persona, /最想要守住病人/);
    assert.match(persona, /最怕再失去一个/);
    assert.match(persona, /对自己撒的谎是我没事/);
    assert.match(c.personaBriefText({ identity: '护士' }), /待定/, '未填字段用「待定」，不能让回执出现 undefined');
    const duel = c.duelBriefText({ identity: '教练', want: '赢', line: '赌上了全队' }, { identity: '老板', want: '撤队', line: '亏损' });
    assert.match(duel, /双人对撞/);
    assert.match(duel, /A 是教练/);
    assert.match(duel, /B 是老板/);
    const mv = c.multiverseBriefText('留下还是离开', [{ no: 'A', route: '留下', cost: '失去自由' }]);
    assert.match(mv, /关键选择：留下还是离开/);
    assert.match(mv, /A 线走「留下」/);
    c.lang = 'en';
    assert.match(c.personaBriefText({ identity: 'Nurse' }), /First-person narrator/);
    assert.match(c.duelBriefText({ identity: 'A' }, { identity: 'B' }), /Head-to-head duel/);
    assert.match(c.multiverseBriefText('Stay or go', []), /Pivotal choice: Stay or go/);
  });

  it('④ structuredModeBrief 仍从可见表单取值，且与重建函数同源', () => {
    const { c, dom } = setup();
    dom.nodes.get('personaIdentity').value = '夜班护士';
    dom.nodes.get('personaWant').value = '守住病人';
    c.selectedMode = 'persona';
    assert.strictEqual(c.structuredModeBrief(), c.personaBriefText({ identity: '夜班护士', want: '守住病人', fear: '', lie: '' }),
      '生成路径与回执重建必须共用同一套合成函数');
    c.selectedMode = 'spark';
    assert.strictEqual(c.structuredModeBrief(), '');
  });

  it('⑤ 回执来源优先级：落库原文 > 结构化输入 > 标签组合 > 改编大纲 > 空', () => {
    const { c } = setup();
    const stored = '标签组合：都市、逆袭\n一句话创意：外卖员复仇';
    assert.strictEqual(c.worksReceiptBrief({ mode: 'tag', bible: { brief: stored }, tags: ['都市'] }), stored, '落库原文最可信，直接展示');
    const persona = c.worksReceiptBrief({ mode: 'persona', bible: { modeInput: { persona: { identity: '夜班护士', want: '守住病人' } } } });
    assert.match(persona, /我是夜班护士/, '旧项目没有落库简报时，结构化输入要能重建');
    const duel = c.worksReceiptBrief({ mode: 'duel', bible: { modeInput: { duel: { a: { identity: '教练' }, b: { identity: '老板' } } } } });
    assert.match(duel, /A 是教练/);
    const mv = c.worksReceiptBrief({ mode: 'multiverse', bible: { modeInput: { multiverse: { choice: '留下还是离开', lines: [{ no: 'A', route: '留下' }] } } } });
    assert.match(mv, /关键选择：留下还是离开/);
    const tag = c.worksReceiptBrief({ mode: 'tag', tags: ['都市', '逆袭'] });
    assert.strictEqual(tag, '标签组合：都市、逆袭', '标签模式只用列表摘要里的 tags 也能重建');
    c.lang = 'en';
    assert.strictEqual(c.worksReceiptBrief({ mode: 'tag', tags: ['都市'] }), 'Tags: EN:都市');
    const adapt = c.worksReceiptBrief({ mode: 'spark', bible: { adaptationDraft: { brief: '保留名场面，强钩子' } } });
    assert.strictEqual(adapt, '保留名场面，强钩子');
    assert.strictEqual(c.worksReceiptBrief({ mode: 'spark' }), '', '什么来源都没有就返回空串，由渲染层整体隐藏');
    assert.strictEqual(c.worksReceiptBrief(null), '');
  });

  it('⑥ 渲染：有回执才出现，合成模式标注「系统合成」，展开/复制可用，切项目不残留', () => {
    const { c, dom, copied } = setup();
    const box = dom.nodes.get('worksReceipt');
    const body = dom.nodes.get('worksReceiptBody');
    const sync = dom.nodes.get('worksReceiptSync');
    const toggle = dom.nodes.get('worksReceiptToggle');
    box.classList.remove('hidden');
    c.renderWorksReceipt({ mode: 'spark' });
    assert.strictEqual(box.classList.contains('hidden'), true, '没有回执时必须整体隐藏，不留空壳');
    c.renderWorksReceipt({ mode: 'persona', bible: { modeInput: { persona: { identity: '夜班护士' } } } });
    assert.strictEqual(box.classList.contains('hidden'), false);
    assert.match(body.textContent, /夜班护士/);
    assert.strictEqual(sync.classList.contains('hidden'), false, '结构化模式要标注系统合成');
    assert.strictEqual(dom.nodes.get('worksReceiptMode').textContent, require('../web/i18n.js').DICT.zh.mode.persona, '模式名走 i18n 名称表');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false', '默认收起');
    toggle.onclick();
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
    assert.strictEqual(box.classList.contains('expanded'), true);
    dom.nodes.get('worksReceiptCopy').onclick();
    assert.match(copied[0], /夜班护士/, '复制的是回执原文');
    c.renderWorksReceipt({ mode: 'tag', bible: { brief: '标签组合：都市' } });
    assert.strictEqual(sync.classList.contains('hidden'), false, '标签模式同样是系统合成');
    c.renderWorksReceipt({ mode: 'spark', bible: { brief: '我手写的创意' } });
    assert.strictEqual(sync.classList.contains('hidden'), true, '手写创意不标系统合成');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false', '换项目重新渲染必须回收起态');
  });

  it('⑦ 文案复用与样式契约：令牌配色、窄屏单列、降动效守卫；分支编辑器不再抢 .br-body', () => {
    for (const key of ['briefReceiptEyebrow', 'briefReceiptCopy', 'briefReceiptExpand', 'briefReceiptCollapse', 'briefReceiptSync', 'briefReceiptHint']) {
      const hits = i18n.split(key + ':').length - 1;
      assert.ok(hits >= 2, `i18n.js 中 ${key} 必须中英各一份（当前 ${hits} 处）`);
    }
    const start = css.indexOf('/* v2.703 作品库创作回执');
    assert.ok(start >= 0, 'styles.css 缺少 v2.703 作品库回执样式块');
    const seg = css.slice(start, start + 4000);
    assert.match(seg, /\.works-receipt/, '缺少回执容器样式');
    assert.doesNotMatch(seg.split('@media')[0], /#[0-9a-fA-F]{3,8}\b/, '配色必须引用主题令牌，不写死色值');
    assert.match(seg, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/, '展开动画必须挂在 no-preference 下');
    assert.match(seg, /@media\s*\(max-width:\s*560px\)/, '窄屏需单独收紧');
    // v2.701 回执正文与互动分支编辑器共用 .br-body 类名，分支的 grid 规则会抢到回执上 → 分支改名
    assert.ok(html.includes('class="br-editor-body"'), '互动分支编辑器容器须改名为 br-editor-body，避免与回执 .br-body 冲突');
    assert.ok(css.includes('.br-editor-body{'), 'styles.css 须同步分支编辑器选择器');
    assert.doesNotMatch(css, /(^|\n)\.br-body\{display:\s*grid/, '不允许再出现无作用域的 .br-body grid 规则（会抢回执正文）');
  });
});
