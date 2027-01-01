#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateAndNormalize, checkArtifactsConsistency } = require('./validators.cjs');
const {
  renderResolvedJson,
  renderMermaid,
  renderMarkdown,
  renderHtml,
} = require('./renderer.cjs');

const VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    return pkg.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
})();

const COMMANDS = new Set(['init', 'build', 'check']);

function parseArgs(argv) {
  const opts = {
    command: '',
    input: '',
    outDir: '',
    baseDir: '',
    boundaryDir: '',
    stem: '',
    targetDir: '',
    name: '',
    check: false,
    force: false,
    help: false,
    version: false,
    positionals: [],
  };

  const args = argv.slice();
  if (args.length > 0 && COMMANDS.has(args[0])) {
    opts.command = args.shift();
  }
  if (opts.command === 'check') opts.check = true;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--input' || arg === '-i') {
      opts.input = args[++i] || '';
    } else if (arg === '--out-dir' || arg === '-o') {
      opts.outDir = args[++i] || '';
    } else if (arg === '--base-dir' || arg === '-b') {
      opts.baseDir = args[++i] || '';
    } else if (arg === '--boundary-dir') {
      opts.boundaryDir = args[++i] || '';
    } else if (arg === '--stem') {
      opts.stem = args[++i] || '';
    } else if (arg === '--name') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--name 需要项目名');
      opts.name = value;
    } else if (arg === '--check') {
      opts.check = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--version' || arg === '-V') {
      opts.version = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`未知参数: ${arg}`);
    } else {
      opts.positionals.push(arg);
    }
  }

  if (opts.command === 'init') {
    if (opts.positionals.length > 1) throw new Error(`未知参数: ${opts.positionals[1]}`);
    opts.targetDir = opts.positionals[0] || '';
    if (opts.input || opts.outDir || opts.baseDir || opts.boundaryDir || opts.stem || opts.check) {
      throw new Error('init 不接受 --input、--out-dir 或 --check');
    }
  } else if (opts.positionals.length > 0) {
    throw new Error(`未知参数: ${opts.positionals[0]}`);
  } else if (opts.force || opts.name) {
    throw new Error('--name 与 --force 仅用于 init');
  }

  return opts;
}

function usageText() {
  return [
    'prd-mindmap — 零依赖 PRD 导图生成与校验',
    '',
    '用法:',
    '  prd-mindmap init [targetDir] [--name <项目名>] [--force]',
    '  prd-mindmap build --input <path.json> --out-dir <dir> [--base-dir <dir>] [--boundary-dir <dir>] [--stem <name>]',
    '  prd-mindmap check --input <path.json> --out-dir <dir> [--base-dir <dir>] [--boundary-dir <dir>] [--stem <name>]',
    '  prd-mindmap --input <path.json> --out-dir <dir> [--base-dir <dir>] [--boundary-dir <dir>] [--stem <name>] [--check]',
    '',
    '参数:',
    '  init [targetDir]   在 <targetDir>/docs/prd/ 生成最小骨架，默认当前目录',
    '  --name             init 时写入导图标题，默认「项目 PRD 导图」',
    '  --force            init 时允许覆盖已有骨架文件',
    '  --input, -i        单一源 PRD JSON（build/check 必填）',
    '  --out-dir, -o      四产物输出目录（build/check 必填）',
    '  --base-dir, -b     相对证据与截图路径的解析基准目录（默认同 --input 所在目录）',
    '  --boundary-dir     可选安全边界根目录，防止相对路径越界',
    '  --stem             输出文件前缀（默认取 --input 文件名去扩展名）',
    '  --check            只读校验模式：不改写任何文件，校验源 JSON 与四产物一致性',
    '  --help, -h         显示帮助',
    '  --version, -V      显示版本',
    '',
    '维护: 只改 JSON，然后 build，再 check。已有文件不会被 init 覆盖，除非加上 --force。',
  ].join('\n');
}

function todayStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function scaffoldDocument(projectName) {
  const title = projectName ? `${projectName} PRD 导图` : '项目 PRD 导图';
  return {
    title,
    subtitle: '单一源 JSON 示例。把示例模块换成这个项目自己的范围。',
    version: 1,
    updatedAt: todayStamp(),
    statuses: ['待建设', '待确认', '已完成·限定范围', '暂不做'],
    boardStatuses: ['已入板', '待入板', '暂不入板', '未标注'],
    priorities: ['P0', 'P1', 'P2', 'P3'],
    modules: [
      {
        id: 'CORE',
        title: '示例模块 · 核心',
        goal: '演示稳定模块编号，以及两个带显式依赖的功能节点。',
        features: [
          {
            id: 'CORE-01',
            title: '示例节点 · 单一源',
            status: '待建设',
            boardStatus: '待入板',
            priority: 'P0',
            phase: 'MVP',
            detail: '用这份 JSON 作为唯一事实来源，生成离线 HTML、Markdown、Mermaid 与规范化 JSON。',
            acceptance: 'build 之后四份产物与源数据一致，check 退出码为 0。',
            risks: '不要手工修改生成文件。',
            dependencies: [],
            evidence: [],
            screenshots: [],
          },
          {
            id: 'CORE-02',
            title: '示例节点 · 显式依赖',
            status: '待确认',
            boardStatus: '待入板',
            priority: 'P1',
            phase: 'MVP',
            detail: '在 dependencies 里写上游节点编号。关系网和 Mermaid 只认这个字段。',
            acceptance: '关系图能从 CORE-01 连到 CORE-02。',
            dependencies: ['CORE-01'],
            evidence: [],
            screenshots: [],
          },
        ],
      },
      {
        id: 'APP',
        title: '示例模块 · 应用',
        goal: '演示第二个模块，以及跨模块依赖。',
        features: [
          {
            id: 'APP-01',
            title: '示例节点 · 跨模块依赖',
            status: '暂不做',
            boardStatus: '暂不入板',
            priority: 'P2',
            phase: 'Later',
            detail: '替换这些示例标题和说明。保留已经发出的编号，新节点只追加新编号。',
            acceptance: 'check 通过，且没有复用旧编号。',
            dependencies: ['CORE-02'],
            evidence: [],
            screenshots: [],
          },
        ],
      },
    ],
  };
}

function scaffoldBuildScript() {
  return `#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function resolveCli() {
  if (process.env.PRD_MINDMAP_CLI) {
    if (!fs.existsSync(process.env.PRD_MINDMAP_CLI)) {
      console.error('[ERROR] PRD_MINDMAP_CLI 指向的文件不存在: ' + process.env.PRD_MINDMAP_CLI);
      process.exit(1);
    }
    return process.env.PRD_MINDMAP_CLI;
  }
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', 'prd-mindmap'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

const cliPath = resolveCli();
if (!cliPath) {
  console.error('[ERROR] 找不到 prd-mindmap。请确认全局命令已安装，或设置 PRD_MINDMAP_CLI 指向 cli.cjs。');
  process.exit(1);
}

const { runCli } = require(cliPath);
const prdDir = __dirname;

process.exitCode = runCli([
  '--input', path.join(prdDir, 'platform-mindmap.json'),
  '--out-dir', prdDir,
  '--base-dir', prdDir,
  ...process.argv.slice(2),
]);
`;
}

function scaffoldReadme() {
  return `# PRD 导图

单一源是 \`platform-mindmap.json\`。不要手改生成的 HTML、Markdown、Mermaid 和 resolved JSON。

## 维护

1. 改 \`platform-mindmap.json\`。已有编号保持不变，新节点只追加新编号。
2. 生成并校验：

\`\`\`sh
prd-mindmap build --input platform-mindmap.json --out-dir .
prd-mindmap check --input platform-mindmap.json --out-dir .
\`\`\`

也可以在本目录运行 \`node build.cjs\`，以及 \`node build.cjs --check\`。
`;
}

function scaffoldFiles(projectName) {
  return {
    'platform-mindmap.json': `${JSON.stringify(scaffoldDocument(projectName), null, 2)}\n`,
    'build.cjs': scaffoldBuildScript(),
    'README.md': scaffoldReadme(),
  };
}

function initProject(options) {
  const targetRoot = path.resolve(options.targetDir || process.cwd());
  const prdDir = path.join(targetRoot, 'docs', 'prd');
  const files = scaffoldFiles(options.name);
  const existing = Object.keys(files).filter((name) => fs.existsSync(path.join(prdDir, name)));

  if (existing.length > 0 && !options.force) {
    console.error(`[ERROR] 拒绝覆盖已有文件: ${existing.join(', ')}`);
    console.error(`目录: ${prdDir}`);
    console.error('如需覆盖这些骨架文件，追加 --force。其它文件不会被删除。');
    return 1;
  }

  fs.mkdirSync(prdDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const absPath = path.join(prdDir, name);
    fs.writeFileSync(absPath, content, 'utf8');
    if (name === 'build.cjs') fs.chmodSync(absPath, 0o755);
  }

  console.log(`[OK] 已初始化 ${prdDir}`);
  console.log('下一步: 编辑 docs/prd/platform-mindmap.json，然后运行 prd-mindmap build 与 prd-mindmap check。');
  return 0;
}

function buildArtifacts(options) {
  const inputPath = path.resolve(options.input);
  const outDir = path.resolve(options.outDir);
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : path.dirname(inputPath);
  const boundaryDir = options.boundaryDir ? path.resolve(options.boundaryDir) : '';
  const stem = options.stem || path.basename(inputPath, path.extname(inputPath));

  if (!fs.existsSync(inputPath)) {
    return { ok: false, errors: [`输入文件不存在: ${inputPath}`], warnings: [], files: {}, model: null };
  }

  let rawData;
  try {
    rawData = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`源 JSON 解析失败: ${err.message}`], warnings: [], files: {}, model: null };
  }

  const validation = validateAndNormalize(rawData, { baseDir, boundaryDir });
  if (!validation.ok) {
    return { ok: false, errors: validation.errors, warnings: validation.warnings, files: {}, model: null };
  }

  const model = validation.model;
  const files = {
    [path.join(outDir, `${stem}.html`)]: renderHtml(model, { stem, source: rawData }),
    [path.join(outDir, `${stem}.md`)]: renderMarkdown(model, { stem }),
    [path.join(outDir, `${stem}.mmd`)]: renderMermaid(model),
    [path.join(outDir, `${stem}.resolved.json`)]: renderResolvedJson(model),
  };

  if (options.check) {
    const consistency = checkArtifactsConsistency(files);
    if (!consistency.ok) {
      return {
        ok: false,
        errors: consistency.errors,
        warnings: validation.warnings,
        files,
        model,
      };
    }
    return {
      ok: true,
      errors: [],
      warnings: validation.warnings,
      files,
      model,
    };
  }

  fs.mkdirSync(outDir, { recursive: true });
  for (const [absPath, content] of Object.entries(files)) {
    fs.writeFileSync(absPath, content, 'utf8');
  }

  return {
    ok: true,
    errors: [],
    warnings: validation.warnings,
    files,
    model,
  };
}

function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(`[ERROR] ${err.message}\n\n${usageText()}`);
    return 1;
  }

  if (opts.version) {
    console.log(VERSION);
    return 0;
  }

  if (opts.help || argv.length === 0) {
    console.log(usageText());
    return 0;
  }

  if (opts.command === 'init') {
    try {
      return initProject(opts);
    } catch (err) {
      console.error(`[ERROR] 初始化失败: ${err.message}`);
      return 1;
    }
  }

  if (!opts.input || !opts.outDir) {
    console.error(`[ERROR] 缺少必填参数 --input 或 --out-dir\n\n${usageText()}`);
    return 1;
  }

  const result = buildArtifacts(opts);

  if (result.warnings.length > 0) {
    for (const w of result.warnings) {
      console.warn(`[WARN] ${w}`);
    }
  }

  if (!result.ok) {
    for (const e of result.errors) {
      console.error(`[ERROR] ${e}`);
    }
    return 1;
  }

  const s = result.model.summary;
  const action = opts.check ? '校验通过' : '生成完成';
  console.log(
    `[OK] ${action}：${s.modules} 模块 · ${s.features} 节点 · ${s.dependencyEdges} 条依赖边 · ${s.screenshots} 张截图（4 份同源产物已同步）`
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = runCli();
}

module.exports = {
  parseArgs,
  buildArtifacts,
  runCli,
  initProject,
  scaffoldFiles,
  VERSION,
};
