import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain/frontend/node_modules/typescript/lib/typescript.js');
const source = fs.readFileSync(new URL('../frontend/src/pages/StrategyWorkspace.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('StrategyWorkspace.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const titles = ['当前持仓研究年化', '当前持仓研究最大回撤', '目标策略研究年化', '目标策略研究最大回撤'];
const nodes = new Map();
let formatter = '';
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'portfolioResultMetric') formatter = node.getText(tree);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === 'Statistic') {
    const title = node.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(tree) === 'title');
    if (title?.initializer && ts.isStringLiteral(title.initializer) && titles.includes(title.initializer.text)) {
      assert(!nodes.has(title.initializer.text), 'ambiguous metric title');
      nodes.set(title.initializer.text, node);
    }
  }
  ts.forEachChild(node, visit);
}
visit(tree);
assert.equal(nodes.size, 4);

// Run only the real JSX props and its pure formatter, not the application imports.
function props(title, current = {}, target = {}) {
  const attributes = nodes.get(title).attributes.properties.map(prop => {
    if (ts.isJsxSpreadAttribute(prop)) return `...(${prop.expression.getText(tree)})`;
    const name = prop.name.getText(tree);
    const value = prop.initializer;
    if (!value) return `${JSON.stringify(name)}:true`;
    if (ts.isStringLiteral(value)) return `${JSON.stringify(name)}:${JSON.stringify(value.text)}`;
    assert(ts.isJsxExpression(value) && value.expression, 'unexpected metric prop');
    return `${JSON.stringify(name)}:(${value.expression.getText(tree)})`;
  });
  const code = `${formatter}\nresult = (${`(suggestionCurrent, suggestionTarget) => ({${attributes.join(',')}})`})(current,target);`;
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const context = vm.createContext({ current, target, result: null });
  new vm.Script(js).runInContext(context, { timeout: 1000 });
  return context.result;
}

for (const title of titles) {
  test(`${title}: missing is not a zero return`, () => {
    const actual = props(title);
    assert.equal(actual.value, '未提供');
    assert.equal(actual.suffix, undefined);
  });
  test(`${title}: explicit null and invalid numbers remain unavailable`, () => {
    for (const value of [null, NaN, Infinity, -Infinity, '0']) {
      const strategy = { metrics: { annualizedReturnPercent: value, maxDrawdownPercent: value, monthlyMaxDrawdownPercent: value } };
      const actual = props(title, strategy, strategy);
      assert.equal(actual.value, '未提供');
      assert.equal(actual.suffix, undefined);
    }
  });
  test(`${title}: genuine zero and signed metrics are preserved`, () => {
    for (const value of [0, -12.34, 8.75]) {
      const strategy = { metrics: { annualizedReturnPercent: value, maxDrawdownPercent: value } };
      const actual = props(title, strategy, strategy);
      assert.equal(actual.value, value);
      assert.equal(actual.suffix, '%');
      assert.equal(actual.precision, 2);
    }
  });
}
test('both drawdown views preserve the existing monthly fallback', () => {
  const strategy = { metrics: { maxDrawdownPercent: null, monthlyMaxDrawdownPercent: -4.25 } };
  for (const title of [titles[1], titles[3]]) assert.equal(props(title, strategy, strategy).value, -4.25);
});
