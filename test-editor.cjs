'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createEditor } = require('./edit-state.cjs');
const { validateAndNormalize } = require('./validators.cjs');

const feature = (id, title = id) => ({ id, title, detail: '读者在借阅台领取预订的图书。' });
const source = () => ({
  title: '虚构图书馆借阅',
  custom: { edition: 2 },
  modules: [{ id: 'LIB', title: '借阅台', custom: true, features: [
    { ...feature('LIB-01', '读者取书'), custom: ['keep'] },
  ] }],
});
const candidate = (...features) => ({ modules: [{ id: 'LIB', features }] });
const setup = () => createEditor(source(), validateAndNormalize);

function cliRoundtrip(inputSource) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-mindmap-test-'));
  try {
    const input = path.join(dir, 'library.json');
    fs.writeFileSync(input, inputSource);
    for (const command of ['build', 'check']) {
      const output = execFileSync(process.execPath, [path.join(__dirname, 'cli.cjs'), command, '-i', input, '-o', dir], { encoding: 'utf8' });
      assert.match(output, /^\[OK\]/);
    }
    return fs.readFileSync(path.join(dir, 'library.html'), 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('旧结构未填状态、来源或编辑字段时仍可构建与校验', () => {
  const html = cliRoundtrip(JSON.stringify(source()));
  for (const view of ['导图卡片', 'PRD 详单', '入板/切片表', '关系网视图']) assert.ok(html.includes(view));
  const legacy = source();
  const item = legacy.modules[0].features[0];
  item.maturity = 'planned';
  item.name = item.title;
  item.summary = item.detail;
  delete item.title;
  delete item.detail;
  assert.match(cliRoundtrip(JSON.stringify(legacy)), /读者取书/);
});

test('同 ID 非覆盖、墓碑、并列冲突、重复导入与合并撤销', () => {
  const editor = setup();
  assert.throws(() => editor.remove(''), /受保护/);
  assert.throws(() => editor.remove('LIB-01'), /受保护/);
  editor.patch('LIB-01', { title: '用户改后的取书步骤', source: '借阅台访谈', notes: '保留预约时段', status: 'planned' });
  editor.add('LIB-01', feature('LIB-02'), true);
  editor.remove('LIB-02');
  const before = editor.exportSource();
  const incoming = candidate(feature('LIB-01', '候选取书步骤'), feature('LIB-02'), feature('LIB-03'));
  const preview = editor.preview(incoming);
  assert.deepEqual(preview.added, ['LIB-03']);
  assert.deepEqual(preview.skipped, ['LIB-02']);
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.conflicts[0].changes, [{
    key: 'title', current: '用户改后的取书步骤', incoming: '候选取书步骤',
  }]);
  assert.equal(editor.exportSource(), before);
  preview.apply();
  const after = JSON.parse(editor.exportSource());
  assert.equal(after.modules[0].features[0].title, '用户改后的取书步骤');
  assert.deepEqual(after.modules[0].features.map((item) => item.id), ['LIB-01', 'LIB-03']);
  assert.equal(editor.preview(incoming).changed, false);
  assert.deepEqual(editor.preview(incoming).added, []);
  const restored = createEditor(source(), validateAndNormalize, JSON.parse(JSON.stringify(editor.serialize())));
  assert.equal(restored.restored, true);
  restored.undo();
  assert.equal(restored.exportSource(), before);
  assert.deepEqual(restored.current().conflicts, []);
  restored.redo();
  assert.deepEqual(JSON.parse(restored.exportSource()), after);
  assert.equal(restored.current().conflicts.length, 1);
});

test('导出保留未知字段和父关系，重新构建后墓碑依旧有效', () => {
  const editor = setup();
  editor.add('LIB-01', feature('LIB-02'), true);
  editor.add('LIB-02', feature('LIB-03'), false);
  editor.add('LIB-01', feature('LIB-04'), false);
  editor.remove('LIB-04');
  const exported = editor.exportSource();
  const parsed = JSON.parse(exported);
  assert.deepEqual(parsed.custom, { edition: 2 });
  assert.equal(parsed.modules[0].custom, true);
  assert.deepEqual(parsed.modules[0].features[0].custom, ['keep']);
  assert.deepEqual(parsed.modules[0].features.map((item) => item.mindmapParentId), [undefined, 'LIB-01', 'LIB-01']);
  cliRoundtrip(exported);
  const rebuilt = createEditor(parsed, validateAndNormalize);
  assert.deepEqual(rebuilt.preview(candidate(feature('LIB-04'))).skipped, ['LIB-04']);
});

test('非法候选与过期预览不能写入，父关系不可删除到悬空', () => {
  const editor = setup();
  const before = editor.exportSource();
  const invalid = editor.preview(candidate({ ...feature('LIB-02'), dependencies: ['LIB-99'] }));
  assert.match(invalid.errors.join('\n'), /不存在/);
  assert.throws(invalid.apply, /不存在/);
  assert.equal(editor.exportSource(), before);
  assert.throws(() => editor.preview(candidate(feature('LIB-02'), feature('LIB-02'))), /重复/);
  const stale = editor.preview(candidate(feature('LIB-02')));
  editor.add('LIB-01', feature('LIB-03'), false);
  assert.throws(stale.apply, /重新预览/);
  editor.add('LIB-03', feature('LIB-04'), true);
  assert.throws(() => editor.remove('LIB-03'), /父节点/);
});

test('发布文件与构建页无外链、个人路径、邮箱、凭据或 IP', () => {
  const patterns = [
    /https?:\/\//i,
    new RegExp('/(?:' + 'Users|home' + ')/[^/\\s]+/|[A-Za-z]:[\\\\/](?:' + 'Users' + ')[\\\\/]', 'i'),
    /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/,
    /(?:sk-|gh[pousr]_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{16,}/,
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  ];
  const example = path.join(__dirname, 'examples', 'sample-prd', 'docs', 'prd');
  const files = [
    ...fs.readdirSync(__dirname, { withFileTypes: true }).filter((item) => item.isFile() && (/\.(?:cjs|json|md)$/.test(item.name) || item.name === 'LICENSE')).map((item) => path.join(__dirname, item.name)),
    ...fs.readdirSync(example).map((file) => path.join(example, file)),
  ];
  for (const file of files) {
    let contents = fs.readFileSync(file, 'utf8');
    if (path.basename(file) === 'test.cjs') {
      contents = contents.replace('https:' + '//example.com/remote.md', '');
    }
    if (file.endsWith('.svg')) {
      const namespace = 'xmlns="' + 'http:' + '//www.w3.org/2000/svg"';
      contents = contents.replace(namespace, '');
    }
    for (const pattern of patterns) assert.ok(!pattern.test(contents), path.basename(file) + ' contains a scan hit');
    if (file.endsWith('.html')) assert.doesNotMatch(contents, /<script[^>]+src=|<link[^>]+href=/i);
  }
  for (const pattern of patterns) assert.doesNotMatch(cliRoundtrip(JSON.stringify(source())), pattern);
});
