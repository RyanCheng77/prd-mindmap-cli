'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { createValidator } = require('./validate-document.cjs');

const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript|data):/i;
const EXTERNAL_URL_RE = /^https?:\/\//i;

function checkLocalFilePath(relPath, baseDir, label, errors, warnings, options = {}) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    errors.push(`${label} 路径为空`);
    return;
  }
  if (relPath.includes('\0')) {
    errors.push(`${label} 包含非法空字符: ${relPath}`);
    return;
  }
  if (UNSAFE_SCHEME_RE.test(relPath)) {
    errors.push(`${label} 禁止使用不安全协议: ${relPath}`);
    return;
  }
  if (EXTERNAL_URL_RE.test(relPath)) {
    errors.push(`${label} 禁止使用外部网络链接（必须为离线本地相对路径）: ${relPath}`);
    return;
  }
  if (path.isAbsolute(relPath)) {
    errors.push(`${label} 必须使用相对路径，禁止绝对路径: ${relPath}`);
    return;
  }

  const resolved = path.resolve(baseDir, relPath);
  if (options.boundaryDir) {
    const boundary = path.resolve(options.boundaryDir);
    if (resolved !== boundary && !resolved.startsWith(boundary + path.sep)) {
      errors.push(`${label} 越出允许目录范围 (${boundary}): ${relPath}`);
      return;
    }
  }

  if (!fs.existsSync(resolved)) {
    errors.push(`${label} 文件不存在: ${relPath}`);
    return;
  }

  const stat = fs.statSync(resolved);
  if (options.requireNonEmptyFile) {
    if (!stat.isFile() || stat.size === 0) {
      errors.push(`${label} 文件为空或不是常规文件: ${relPath}`);
    } else if (options.warnMaxBytes && stat.size > options.warnMaxBytes) {
      warnings.push(`${label} 文件体积较大 (${Math.round(stat.size / 1024)}KB): ${relPath}`);
    }
  }
}

const { DEFAULT_STATUSES } = createValidator();

function validateAndNormalize(rawData, options = {}) {
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : process.cwd();
  const checkAsset = options.skipFileCheck ? undefined : (file, id, screenshot, errors, warnings, index) => {
    const label = `节点 ${id} ${screenshot ? `截图[${index}]` : '证据'}`;
    checkLocalFilePath(file, baseDir, label, errors, warnings, {
      boundaryDir: options.boundaryDir,
      requireNonEmptyFile: screenshot,
      warnMaxBytes: screenshot ? 512 * 1024 : undefined,
    });
  };
  return createValidator(checkAsset).validateAndNormalize(rawData);
}

/**
 * Verify that all expected output files exist on disk and exactly match newly rendered content.
 * @param {Record<string, string>} expectedFiles - Map of absolute file path -> expected UTF-8 content
 * @returns {{ ok: boolean, errors: string[] }}
 */
function checkArtifactsConsistency(expectedFiles) {
  const errors = [];
  for (const [absPath, expectedContent] of Object.entries(expectedFiles)) {
    if (!fs.existsSync(absPath)) {
      errors.push(`产物缺失: ${absPath}`);
      continue;
    }
    const actualContent = fs.readFileSync(absPath, 'utf8');
    if (actualContent !== expectedContent) {
      errors.push(`产物已过期或与源 JSON 不一致: ${absPath}（请重新运行生成命令）`);
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  DEFAULT_STATUSES,
  createValidator,
  validateAndNormalize,
  checkArtifactsConsistency,
};
