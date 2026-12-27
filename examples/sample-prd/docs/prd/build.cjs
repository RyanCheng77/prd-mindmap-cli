#!/usr/bin/env node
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
