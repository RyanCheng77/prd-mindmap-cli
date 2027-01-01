#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { buildArtifacts } = require('./cli.cjs');

const CLI_PATH = path.join(__dirname, 'cli.cjs');

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-mindmap-cli-test-'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'spec.md'), '# Spec Evidence\n', 'utf8');
  // 1x1 transparent PNG bytes for screenshot test
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  );
  fs.writeFileSync(path.join(dir, 'docs', 'sample.png'), pngBytes);
  return dir;
}

function makeValidSource() {
  return {
    title: '通用测试项目 PRD 导图',
    subtitle: '用于验证零依赖 CLI 引擎四产物与校验规则',
    version: 2,
    updatedAt: '2026-12-22',
    modules: [
      {
        id: 'CORE',
        title: '核心底座',
        goal: '验证自定义非 A-N 模块编码与显式依赖图',
        features: [
          {
            id: 'CORE-01',
            title: '统一数据契约',
            status: '已完成·限定范围',
            boardStatus: '已入板',
            priority: 'P0',
            detail: '定义单一源 JSON 契约与校验规则。',
            acceptance: '合法 JSON 可生成四份同源产物。',
            risks: '需防止手工改写派生 HTML。',
            dependencies: [],
            evidence: ['./docs/spec.md'],
            screenshots: [
              {
                path: './docs/sample.png',
                title: '主视图实测截图',
                date: '2026-12-22',
                scope: '离线预览',
                visualSummary: '验证主视图与灯箱正常展示',
              },
            ],
          },
          {
            id: 'CORE-02',
            title: '依赖关系图渲染',
            status: '待建设',
            boardStatus: '待入板',
            priority: 'P1',
            detail: '基于 dependencies 字段绘制页内 SVG 依赖关系图。',
            acceptance: '支持上下游点击跳转。',
            dependencies: ['CORE-01'],
            evidence: ['./docs/spec.md'],
          },
        ],
      },
      {
        id: 'UI',
        title: '交互视图壳',
        features: [
          {
            id: 'UI-01',
            title: '三维筛选与详情抽屉',
            status: '待确认',
            boardStatus: '待入板',
            priority: 'P1',
            detail: '提供模块、状态、入板/优先级筛选与抽屉面板。',
            acceptance: 'Esc 可关闭灯箱或抽屉。',
            dependencies: ['CORE-02'],
            evidence: [{ path: './docs/spec.md', label: '交互规范证据' }],
          },
        ],
      },
    ],
  };
}

let passed = 0;
function runTest(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('Running prd-mindmap-cli unit tests...');

runTest('1. 合法构建生成四份同源产物且 --check 通过（含自定义模块 ID）', () => {
  const dir = makeTempWorkspace();
  try {
    const input = path.join(dir, 'sample-prd.json');
    const outDir = path.join(dir, 'out');
    fs.writeFileSync(input, JSON.stringify(makeValidSource(), null, 2), 'utf8');

    const res = buildArtifacts({ input, outDir, baseDir: dir, check: false });
    assert.equal(res.ok, true, `预期成功，实际错误: ${res.errors.join('; ')}`);

    const expectedNames = [
      'sample-prd.html',
      'sample-prd.md',
      'sample-prd.mmd',
      'sample-prd.resolved.json',
    ];
    for (const name of expectedNames) {
      const p = path.join(outDir, name);
      assert.equal(fs.existsSync(p), true, `缺少产物: ${name}`);
      assert.ok(fs.statSync(p).size > 0, `产物为空: ${name}`);
    }

    const html = fs.readFileSync(path.join(outDir, 'sample-prd.html'), 'utf8');
    const md = fs.readFileSync(path.join(outDir, 'sample-prd.md'), 'utf8');
    const mmd = fs.readFileSync(path.join(outDir, 'sample-prd.mmd'), 'utf8');
    const resolved = JSON.parse(fs.readFileSync(path.join(outDir, 'sample-prd.resolved.json'), 'utf8'));

    // Zero external URLs in HTML
    assert.equal(/https?:\/\//i.test(html), false, 'HTML 中不得包含外部 http(s):// URL');
    assert.equal(/<link[^>]+href=/i.test(html), false, 'HTML 中不得包含外部 stylesheet link');
    assert.equal(/<script[^>]+src=/i.test(html), false, 'HTML 中不得包含外部 script src');

    // Mermaid flowchart & explicit dependency edges
    assert.ok(mmd.startsWith('flowchart LR'), 'MMD 应使用 flowchart LR');
    assert.ok(mmd.includes('N_CORE_01 --> N_CORE_02'), 'MMD 应包含 CORE-01 -> CORE-02 依赖边');
    assert.ok(mmd.includes('N_CORE_02 --> N_UI_01'), 'MMD 应包含 CORE-02 -> UI-01 依赖边');

    // Markdown & resolved JSON check
    assert.ok(md.includes('#### [CORE-01] 统一数据契约'));
    assert.equal(resolved.summary.modules, 2);
    assert.equal(resolved.summary.features, 3);
    assert.equal(resolved.summary.dependencyEdges, 2);
    assert.equal(resolved.summary.screenshots, 1);

    // --check passes via CLI subprocess
    const stdout = execFileSync(
      process.execPath,
      [CLI_PATH, '--input', input, '--out-dir', outDir, '--base-dir', dir, '--check'],
      { encoding: 'utf8' }
    );
    assert.ok(stdout.includes('[OK] 校验通过'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('2. 拒绝重复节点 ID 与重复模块 ID', () => {
  const dir = makeTempWorkspace();
  try {
    const data = makeValidSource();
    data.modules[0].features.push({
      id: 'CORE-01',
      title: '重复编号节点',
      status: '待建设',
      detail: '重复 ID 应被拒绝。',
      dependencies: [],
      evidence: ['./docs/spec.md'],
    });
    const input = path.join(dir, 'dup.json');
    fs.writeFileSync(input, JSON.stringify(data), 'utf8');

    const res = buildArtifacts({ input, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('节点编号重复: CORE-01')));

    // Duplicate module ID
    const data2 = makeValidSource();
    data2.modules.push({
      id: 'CORE',
      title: '重复模块',
      features: [
        { id: 'CORE-99', title: '子项', status: '待建设', detail: '测试', dependencies: [], evidence: [] },
      ],
    });
    const input2 = path.join(dir, 'dup-mod.json');
    fs.writeFileSync(input2, JSON.stringify(data2), 'utf8');
    const res2 = buildArtifacts({ input: input2, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(res2.ok, false);
    assert.ok(res2.errors.some((e) => e.includes('模块编号重复: CORE')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('3. 拒绝悬空依赖与自依赖', () => {
  const dir = makeTempWorkspace();
  try {
    const data = makeValidSource();
    data.modules[0].features[1].dependencies = ['NO-SUCH-99'];
    const input = path.join(dir, 'dangling.json');
    fs.writeFileSync(input, JSON.stringify(data), 'utf8');

    const res = buildArtifacts({ input, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('不存在的依赖节点: NO-SUCH-99')));

    const dataSelf = makeValidSource();
    dataSelf.modules[0].features[0].dependencies = ['CORE-01'];
    const inputSelf = path.join(dir, 'self.json');
    fs.writeFileSync(inputSelf, JSON.stringify(dataSelf), 'utf8');

    const resSelf = buildArtifacts({ input: inputSelf, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(resSelf.ok, false);
    assert.ok(resSelf.errors.some((e) => e.includes('不能依赖自身')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('4. 缺失证据路径、缺失截图路径、绝对路径与外链均报错', () => {
  const dir = makeTempWorkspace();
  try {
    const data = makeValidSource();
    data.modules[0].features[0].evidence = ['./docs/does-not-exist.md'];
    const input = path.join(dir, 'missing-ev.json');
    fs.writeFileSync(input, JSON.stringify(data), 'utf8');
    const res = buildArtifacts({ input, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('文件不存在')));

    const dataShot = makeValidSource();
    dataShot.modules[0].features[0].screenshots = [{ path: './docs/missing.png', title: '缺失截图' }];
    const inputShot = path.join(dir, 'missing-shot.json');
    fs.writeFileSync(inputShot, JSON.stringify(dataShot), 'utf8');
    const resShot = buildArtifacts({ input: inputShot, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(resShot.ok, false);
    assert.ok(resShot.errors.some((e) => e.includes('截图[0] 文件不存在')));

    const dataUrl = makeValidSource();
    dataUrl.modules[0].features[0].evidence = ['https://example.com/remote.md'];
    const inputUrl = path.join(dir, 'remote-ev.json');
    fs.writeFileSync(inputUrl, JSON.stringify(dataUrl), 'utf8');
    const resUrl = buildArtifacts({ input: inputUrl, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(resUrl.ok, false);
    assert.ok(resUrl.errors.some((e) => e.includes('禁止使用外部网络链接')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('5. --check 检出过期或被篡改的产物且不改写磁盘文件', () => {
  const dir = makeTempWorkspace();
  try {
    const input = path.join(dir, 'stale.json');
    const outDir = path.join(dir, 'out');
    fs.writeFileSync(input, JSON.stringify(makeValidSource(), null, 2), 'utf8');

    const buildRes = buildArtifacts({ input, outDir, baseDir: dir });
    assert.equal(buildRes.ok, true);

    const htmlPath = path.join(outDir, 'stale.html');
    const tampered = fs.readFileSync(htmlPath, 'utf8') + '\n<!-- hand edit -->\n';
    fs.writeFileSync(htmlPath, tampered, 'utf8');

    const checkRes = buildArtifacts({ input, outDir, baseDir: dir, check: true });
    assert.equal(checkRes.ok, false);
    assert.ok(checkRes.errors.some((e) => e.includes('产物已过期或与源 JSON 不一致')));
    // Ensure --check did NOT overwrite the tampered file
    assert.equal(fs.readFileSync(htmlPath, 'utf8'), tampered);

    // Also test source JSON change making all artifacts stale
    const updated = makeValidSource();
    updated.title = '更新后的标题';
    fs.writeFileSync(input, JSON.stringify(updated, null, 2), 'utf8');
    const checkStale = buildArtifacts({ input, outDir, baseDir: dir, check: true });
    assert.equal(checkStale.ok, false);
    assert.equal(checkStale.errors.length, 4, '源 JSON 变更后 4 份产物均应报过期');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('6. XSS 转义：恶意标签与 </script> 无法突破 HTML 与内嵌 JSON', () => {
  const dir = makeTempWorkspace();
  try {
    const data = makeValidSource();
    data.title = '安全测试 <script>alert("xss-title")</script>';
    data.subtitle = '"><img src=x onerror=alert(1)>';
    data.modules[0].features[0].title = '节点 </script><svg onload=alert(2)>';
    data.modules[0].features[0].detail = '详情 <iframe src="javascript:alert(3)"></iframe>';
    data.modules[0].features[0].acceptance = '验收 & < > " \' 转义检查';

    const input = path.join(dir, 'xss.json');
    const outDir = path.join(dir, 'out');
    fs.writeFileSync(input, JSON.stringify(data, null, 2), 'utf8');

    const res = buildArtifacts({ input, outDir, baseDir: dir });
    assert.equal(res.ok, true, `构建失败: ${res.errors.join('; ')}`);

    const html = fs.readFileSync(path.join(outDir, 'xss.html'), 'utf8');
    assert.equal(html.includes('<script>alert("xss-title")</script>'), false, '标题中的 script 必须被转义');
    assert.equal(html.includes('<img src=x onerror=alert(1)>'), false, '副标题中的 img onerror 必须被转义');
    assert.equal(html.includes('</script><svg onload=alert(2)>'), false, 'JSON 中的 </script> 必须被转义为 \\u003c');
    assert.equal(html.includes('<iframe src='), false, '正文中的 iframe 必须被转义');
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss-title&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('\\u003c/script\\u003e\\u003csvg onload=alert(2)\\u003e'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('7. 拒绝无效状态枚举与父子模块前缀不一致', () => {
  const dir = makeTempWorkspace();
  try {
    const data = makeValidSource();
    data.modules[0].features[0].status = '瞎编的状态';
    const input = path.join(dir, 'bad-status.json');
    fs.writeFileSync(input, JSON.stringify(data), 'utf8');
    const res = buildArtifacts({ input, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('状态无效')));

    const dataMismatch = makeValidSource();
    dataMismatch.modules[0].features[0].id = 'UI-99';
    const inputMismatch = path.join(dir, 'mismatch.json');
    fs.writeFileSync(inputMismatch, JSON.stringify(dataMismatch), 'utf8');
    const resMismatch = buildArtifacts({ input: inputMismatch, outDir: path.join(dir, 'out'), baseDir: dir });
    assert.equal(resMismatch.ok, false);
    assert.ok(resMismatch.errors.some((e) => e.includes('归属模块不一致')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function runCli(args, cwd) {
  return execFileSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertHtmlOffline(html) {
  assert.equal(/https?:\/\//i.test(html), false, 'HTML 中不得包含外部 http(s):// URL');
  assert.equal(/<link[^>]+href=/i.test(html), false, 'HTML 中不得包含外部 stylesheet link');
  assert.equal(/<script[^>]+src=/i.test(html), false, 'HTML 中不得包含外部 script src');
}

runTest('8. init 默认拒绝覆盖已有骨架，--force 才覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-mindmap-init-guard-'));
  try {
    const prdDir = path.join(dir, 'docs', 'prd');
    fs.mkdirSync(prdDir, { recursive: true });
    const jsonPath = path.join(prdDir, 'platform-mindmap.json');
    fs.writeFileSync(jsonPath, '{"title":"KEEP"}\n', 'utf8');

    let refused = null;
    try {
      runCli(['init', dir], dir);
    } catch (err) {
      refused = err;
    }
    assert.ok(refused, '已有文件时 init 必须失败');
    assert.equal(refused.status, 1);
    assert.match(String(refused.stderr), /拒绝覆盖已有文件/);
    assert.equal(fs.readFileSync(jsonPath, 'utf8'), '{"title":"KEEP"}\n');
    assert.equal(fs.existsSync(path.join(prdDir, 'README.md')), false);
    assert.equal(fs.existsSync(path.join(prdDir, 'build.cjs')), false);

    const stdout = runCli(['init', dir, '--force', '--name', '覆盖示例'], dir);
    assert.match(stdout, /\[OK\] 已初始化/);
    const rewritten = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(rewritten.title, '覆盖示例 PRD 导图');
    assert.equal(fs.existsSync(path.join(prdDir, 'README.md')), true);
    assert.equal(fs.existsSync(path.join(prdDir, 'build.cjs')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('9. init 生成 2 模块 3 节点的通用模板，且不含业务专有文案', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-mindmap-init-template-'));
  try {
    const stdout = runCli(['init', dir, '--name', '通用示例'], dir);
    assert.match(stdout, /\[OK\] 已初始化/);

    const prdDir = path.join(dir, 'docs', 'prd');
    const jsonPath = path.join(prdDir, 'platform-mindmap.json');
    const raw = fs.readFileSync(jsonPath, 'utf8');
    const readme = fs.readFileSync(path.join(prdDir, 'README.md'), 'utf8');
    const buildScript = fs.readFileSync(path.join(prdDir, 'build.cjs'), 'utf8');
    const bundled = `${raw}\n${readme}\n${buildScript}`;
    assert.doesNotMatch(bundled, /\/Users\/[^/]+\//);

    const data = JSON.parse(raw);
    assert.equal(data.title, '通用示例 PRD 导图');
    assert.equal(data.modules.length, 2);
    const featureCount = data.modules.reduce((sum, mod) => sum + mod.features.length, 0);
    assert.equal(featureCount, 3);
    assert.match(readme, /prd-mindmap build/);
    assert.match(readme, /prd-mindmap check/);
    assert.match(buildScript, /runCli/);

    const buildOut = runCli([
      'build',
      '--input', jsonPath,
      '--out-dir', prdDir,
      '--base-dir', prdDir,
    ], prdDir);
    assert.match(buildOut, /\[OK\] 生成完成：2 模块 · 3 节点/);

    const names = [
      'platform-mindmap.html',
      'platform-mindmap.md',
      'platform-mindmap.mmd',
      'platform-mindmap.resolved.json',
    ];
    for (const name of names) {
      const filePath = path.join(prdDir, name);
      assert.equal(fs.existsSync(filePath), true, `缺少产物: ${name}`);
      assert.ok(fs.statSync(filePath).size > 0, `产物为空: ${name}`);
    }
    assertHtmlOffline(fs.readFileSync(path.join(prdDir, 'platform-mindmap.html'), 'utf8'));

    const checkOut = runCli([
      'check',
      '--input', jsonPath,
      '--out-dir', prdDir,
      '--base-dir', prdDir,
    ], prdDir);
    assert.match(checkOut, /\[OK\] 校验通过：2 模块 · 3 节点/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('10. --help/--version 可用，全局命令或入口脚本能 build + check', () => {
  const help = runCli(['--help'], __dirname);
  assert.match(help, /prd-mindmap init/);
  assert.match(help, /--check/);
  const version = runCli(['--version'], __dirname).trim();
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.equal(version, pkg.version);
  assert.equal(pkg.bin['prd-mindmap'], './cli.cjs');

  const homeBin = path.join(os.homedir(), '.local', 'bin', 'prd-mindmap');
  let bin = '';
  if (fs.existsSync(homeBin) && fs.realpathSync(homeBin) === fs.realpathSync(CLI_PATH)) {
    bin = homeBin;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-mindmap-global-'));
  try {
    const argsPrefix = bin ? [] : [CLI_PATH];
    const command = bin || process.execPath;
    const invoke = (args) => execFileSync(command, [...argsPrefix, ...args], {
      encoding: 'utf8',
      cwd: dir,
    });

    assert.match(invoke(['init', dir]), /\[OK\] 已初始化/);
    const jsonPath = path.join(dir, 'docs', 'prd', 'platform-mindmap.json');
    const outDir = path.join(dir, 'docs', 'prd');
    assert.match(invoke(['build', '--input', jsonPath, '--out-dir', outDir]), /\[OK\] 生成完成：2 模块 · 3 节点/);
    assert.match(invoke(['check', '--input', jsonPath, '--out-dir', outDir]), /\[OK\] 校验通过：2 模块 · 3 节点/);
    assertHtmlOffline(fs.readFileSync(path.join(outDir, 'platform-mindmap.html'), 'utf8'));
    const legacy = invoke(['--input', jsonPath, '--out-dir', outDir, '--check']);
    assert.match(legacy, /\[OK\] 校验通过/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

runTest('11. 灯箱交互和焦点恢复包含在离线产物中', () => {
  const source = fs.readFileSync(path.join(__dirname, 'renderer.cjs'), 'utf8');
  assert.match(source, /ev\.key === 'Escape'/);
  assert.match(source, /ev\.target === lightbox/);
  assert.match(source, /lightboxOpener\.focus\(\)/);
  assert.ok(source.includes('repeat(auto-fit,minmax(min(140px,100%),1fr))')); 
});

runTest('12. 发布文本无个人路径与凭据', () => {
  function scan(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory() && item.name === '.git') continue;
      if (item.isDirectory()) scan(file);
      else if (!/\.(png|jpg|jpeg)$/i.test(item.name)) {
        const text = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(text, new RegExp('/' + 'Users/' + '[^/\\s]+/'));
        assert.doesNotMatch(text, new RegExp('sk-' + '[A-Za-z0-9]{24,}'));
      }
    }
  }
  scan(__dirname);
});

if (process.exitCode) {
  console.error('Unit tests FAILED.');
} else {
  console.log(`All ${passed} unit tests PASSED.`);
}
