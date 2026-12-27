'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_STATUSES = [
  '待建设',
  '待确认',
  '进行中',
  '局部实现·待完善',
  '已有实现·待验收',
  '已完成·限定范围',
  '已验收·限定范围',
  '暂不做',
  '已废弃',
  'planned',
  'tbd',
  'in-progress',
  'partial',
  'done',
  'deferred',
  'deprecated',
];

const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript|data):/i;
const EXTERNAL_URL_RE = /^https?:\/\//i;
const MODULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const FEATURE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function normalizeEvidenceItem(item) {
  if (typeof item === 'string') {
    const trimmed = item.trim();
    return { path: trimmed, label: trimmed };
  }
  if (item && typeof item === 'object') {
    const p = typeof item.path === 'string' ? item.path.trim() : '';
    const label = isNonEmptyString(item.label) ? item.label.trim() : p;
    return { path: p, label };
  }
  return { path: '', label: '' };
}

function normalizeScreenshotItem(shot) {
  if (!shot || typeof shot !== 'object') return null;
  return {
    path: typeof shot.path === 'string' ? shot.path.trim() : '',
    title: typeof shot.title === 'string' ? shot.title.trim() : '',
    date: typeof shot.date === 'string' ? shot.date.trim() : '',
    scope: typeof shot.scope === 'string' ? shot.scope.trim() : '',
    visualSummary: typeof shot.visualSummary === 'string' ? shot.visualSummary.trim() : '',
  };
}

function normalizeBoardStatus(feature) {
  if (isNonEmptyString(feature.boardStatus)) return feature.boardStatus.trim();
  if (typeof feature.inBoard === 'boolean') return feature.inBoard ? '已入板' : '暂不入板';
  return '未标注';
}

function normalizePriority(feature) {
  if (isNonEmptyString(feature.priority)) return feature.priority.trim();
  return '未标注';
}

function normalizeFeature(rawFeature, mod) {
  const title = isNonEmptyString(rawFeature.title)
    ? rawFeature.title.trim()
    : (isNonEmptyString(rawFeature.name) ? rawFeature.name.trim() : '');
  const status = isNonEmptyString(rawFeature.status)
    ? rawFeature.status.trim()
    : (isNonEmptyString(rawFeature.maturity) ? rawFeature.maturity.trim() : '');
  const detail = typeof rawFeature.detail === 'string'
    ? rawFeature.detail.trim()
    : (typeof rawFeature.summary === 'string' ? rawFeature.summary.trim() : '');
  const acceptance = typeof rawFeature.acceptance === 'string' ? rawFeature.acceptance.trim() : '';
  const risks = typeof rawFeature.risks === 'string'
    ? rawFeature.risks.trim()
    : (typeof rawFeature.boundary === 'string' ? rawFeature.boundary.trim() : '');
  const phase = isNonEmptyString(rawFeature.phase)
    ? rawFeature.phase.trim()
    : (isNonEmptyString(rawFeature.slice) ? rawFeature.slice.trim() : '');
  const owner = isNonEmptyString(rawFeature.owner) ? rawFeature.owner.trim() : '';
  const tags = Array.isArray(rawFeature.tags)
    ? rawFeature.tags.filter(isNonEmptyString).map((t) => t.trim())
    : [];
  const dependencies = Array.isArray(rawFeature.dependencies)
    ? rawFeature.dependencies.map((d) => (typeof d === 'string' ? d.trim() : d))
    : [];
  const evidence = Array.isArray(rawFeature.evidence)
    ? rawFeature.evidence.map(normalizeEvidenceItem)
    : [];
  const screenshots = Array.isArray(rawFeature.screenshots)
    ? rawFeature.screenshots.map(normalizeScreenshotItem)
    : [];
  const prd = rawFeature.prd && typeof rawFeature.prd === 'object' ? { ...rawFeature.prd } : null;

  return {
    id: typeof rawFeature.id === 'string' ? rawFeature.id.trim() : '',
    moduleId: mod.id,
    moduleTitle: mod.title,
    title,
    status,
    boardStatus: normalizeBoardStatus(rawFeature),
    priority: normalizePriority(rawFeature),
    phase,
    owner,
    tags,
    detail,
    acceptance,
    risks,
    dependencies,
    evidence,
    screenshots,
    prd,
  };
}

function checkLocalFilePath(relPath, baseDir, label, errors, warnings, options = {}) {
  if (!isNonEmptyString(relPath)) {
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

function detectDependencyCycles(nodes, edges) {
  const adj = new Map();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (adj.has(e.from)) adj.get(e.from).push(e.to);
  }
  const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const cycles = [];
  const stack = [];

  function dfs(u) {
    state.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      const st = state.get(v) || 0;
      if (st === 1) {
        const idx = stack.indexOf(v);
        cycles.push(stack.slice(idx).concat(v).join(' -> '));
      } else if (st === 0) {
        dfs(v);
      }
    }
    stack.pop();
    state.set(u, 2);
  }

  for (const n of nodes) {
    if ((state.get(n.id) || 0) === 0) dfs(n.id);
  }
  return cycles;
}

/**
 * Validate raw PRD JSON and produce a normalized, deterministic model.
 * @param {object} rawData
 * @param {object} options
 * @param {string} options.baseDir - Base directory for resolving relative evidence/screenshot paths
 * @param {string} [options.boundaryDir] - Optional root boundary directory
 * @param {boolean} [options.skipFileCheck=false] - Skip filesystem existence checks (rare; false by default)
 */
function validateAndNormalize(rawData, options = {}) {
  const errors = [];
  const warnings = [];
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : process.cwd();
  const skipFileCheck = Boolean(options.skipFileCheck);

  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return { ok: false, errors: ['源 JSON 根节点必须为对象'], warnings, model: null };
  }

  if (!isNonEmptyString(rawData.title)) {
    errors.push('缺少必填字段: title');
  }
  if (!Array.isArray(rawData.modules) || rawData.modules.length === 0) {
    errors.push('缺少必填字段或为空: modules');
  }

  const allowedStatuses = Array.isArray(rawData.statuses) && rawData.statuses.length > 0
    ? rawData.statuses.filter(isNonEmptyString).map((s) => s.trim())
    : DEFAULT_STATUSES;

  const allowedBoardStatuses = Array.isArray(rawData.boardStatuses) && rawData.boardStatuses.length > 0
    ? rawData.boardStatuses.filter(isNonEmptyString).map((s) => s.trim())
    : null;

  const allowedPriorities = Array.isArray(rawData.priorities) && rawData.priorities.length > 0
    ? rawData.priorities.filter(isNonEmptyString).map((s) => s.trim())
    : null;

  const moduleIdSet = new Set();
  const featureIdSet = new Set();
  const normalizedModules = [];
  const allFeatures = [];

  for (let mi = 0; mi < (rawData.modules || []).length; mi++) {
    const rawMod = rawData.modules[mi];
    if (!rawMod || typeof rawMod !== 'object') {
      errors.push(`modules[${mi}] 必须为对象`);
      continue;
    }
    const modId = typeof rawMod.id === 'string' ? rawMod.id.trim() : '';
    const modTitle = isNonEmptyString(rawMod.title)
      ? rawMod.title.trim()
      : (isNonEmptyString(rawMod.name) ? rawMod.name.trim() : '');

    if (!MODULE_ID_RE.test(modId)) {
      errors.push(`模块编号无效 (modules[${mi}].id): ${JSON.stringify(rawMod.id)}`);
    } else if (moduleIdSet.has(modId)) {
      errors.push(`模块编号重复: ${modId}`);
    } else {
      moduleIdSet.add(modId);
    }

    if (!modTitle) {
      errors.push(`模块缺少标题 (modules[${mi}] / ${modId || 'unknown'})`);
    }

    if (!Array.isArray(rawMod.features) || rawMod.features.length === 0) {
      errors.push(`模块 ${modId || mi} 缺少 features 或为空`);
      continue;
    }

    const modObj = {
      id: modId,
      title: modTitle,
      goal: typeof rawMod.goal === 'string' ? rawMod.goal.trim() : '',
      summary: typeof rawMod.summary === 'string' ? rawMod.summary.trim() : '',
      features: [],
    };

    for (let fi = 0; fi < rawMod.features.length; fi++) {
      const rawFeat = rawMod.features[fi];
      if (!rawFeat || typeof rawFeat !== 'object') {
        errors.push(`模块 ${modId} 的 features[${fi}] 必须为对象`);
        continue;
      }

      const feat = normalizeFeature(rawFeat, modObj);

      if (!FEATURE_ID_RE.test(feat.id)) {
        errors.push(`节点编号无效 (${modId}.features[${fi}]): ${JSON.stringify(rawFeat.id)}`);
      } else if (featureIdSet.has(feat.id)) {
        errors.push(`节点编号重复: ${feat.id}`);
      } else {
        featureIdSet.add(feat.id);
      }

      // Parent-child prefix check when feature ID uses `<moduleId>-...` convention
      if (feat.id && modId && feat.id.includes('-')) {
        const prefix = feat.id.split('-')[0];
        if (prefix !== modId) {
          errors.push(`节点 ${feat.id} 归属模块不一致：位于模块 ${modId} 下，但前缀为 ${prefix}`);
        }
      }

      if (!feat.title) {
        errors.push(`节点 ${feat.id || `${modId}[${fi}]`} 缺少必填字段: title`);
      }
      if (!feat.detail) {
        errors.push(`节点 ${feat.id || `${modId}[${fi}]`} 缺少必填字段: detail`);
      }
      if (!feat.status || !allowedStatuses.includes(feat.status)) {
        errors.push(`节点 ${feat.id || `${modId}[${fi}]`} 状态无效: ${JSON.stringify(feat.status)}（允许值：${allowedStatuses.join(' / ')}）`);
      }
      if (allowedBoardStatuses && feat.boardStatus !== '未标注' && !allowedBoardStatuses.includes(feat.boardStatus)) {
        errors.push(`节点 ${feat.id} 入板状态无效: ${feat.boardStatus}`);
      }
      if (allowedPriorities && feat.priority !== '未标注' && !allowedPriorities.includes(feat.priority)) {
        errors.push(`节点 ${feat.id} 优先级无效: ${feat.priority}`);
      }

      if (rawFeat.dependencies !== undefined && !Array.isArray(rawFeat.dependencies)) {
        errors.push(`节点 ${feat.id} 的 dependencies 必须为数组`);
      }
      if (rawFeat.evidence !== undefined && !Array.isArray(rawFeat.evidence)) {
        errors.push(`节点 ${feat.id} 的 evidence 必须为数组`);
      }
      if (rawFeat.screenshots !== undefined && !Array.isArray(rawFeat.screenshots)) {
        errors.push(`节点 ${feat.id} 的 screenshots 必须为数组`);
      }

      // Check evidence files
      if (!skipFileCheck) {
        for (const ev of feat.evidence) {
          checkLocalFilePath(ev.path, baseDir, `节点 ${feat.id} 证据`, errors, warnings, {
            boundaryDir: options.boundaryDir,
          });
        }
      }

      // Check screenshots
      for (let si = 0; si < feat.screenshots.length; si++) {
        const shot = feat.screenshots[si];
        if (!shot || !shot.title || !shot.path) {
          errors.push(`节点 ${feat.id} 截图[${si}] 缺少 title 或 path`);
          continue;
        }
        if (!skipFileCheck) {
          checkLocalFilePath(shot.path, baseDir, `节点 ${feat.id} 截图[${si}]`, errors, warnings, {
            boundaryDir: options.boundaryDir,
            requireNonEmptyFile: true,
            warnMaxBytes: 512 * 1024,
          });
        }
      }

      modObj.features.push(feat);
      allFeatures.push(feat);
    }

    normalizedModules.push(modObj);
  }

  // Validate dependency references (must target an existing feature ID and not self)
  const edges = [];
  const edgeDedup = new Set();
  const dependentsMap = new Map();
  for (const f of allFeatures) dependentsMap.set(f.id, []);

  for (const f of allFeatures) {
    const cleanDeps = [];
    for (const dep of f.dependencies) {
      if (!isNonEmptyString(dep)) {
        errors.push(`节点 ${f.id} 包含无效依赖项: ${JSON.stringify(dep)}`);
        continue;
      }
      if (dep === f.id) {
        errors.push(`节点 ${f.id} 不能依赖自身`);
        continue;
      }
      if (!featureIdSet.has(dep)) {
        errors.push(`节点 ${f.id} 引用了不存在的依赖节点: ${dep}`);
        continue;
      }
      if (!cleanDeps.includes(dep)) {
        cleanDeps.push(dep);
      }
      const edgeKey = `${dep}->${f.id}`;
      if (!edgeDedup.has(edgeKey)) {
        edgeDedup.add(edgeKey);
        edges.push({ from: dep, to: f.id, relation: 'prerequisite' });
        dependentsMap.get(dep).push(f.id);
      }
    }
    f.dependencies = cleanDeps;
  }

  for (const f of allFeatures) {
    f.dependents = dependentsMap.get(f.id) || [];
  }

  const cycles = detectDependencyCycles(allFeatures, edges);
  for (const cyc of cycles) {
    warnings.push(`检测到循环依赖链路: ${cyc}`);
  }

  // Compute summary stats
  const statusCounts = {};
  const boardStatusCounts = {};
  const priorityCounts = {};
  let totalScreenshots = 0;

  for (const f of allFeatures) {
    statusCounts[f.status] = (statusCounts[f.status] || 0) + 1;
    boardStatusCounts[f.boardStatus] = (boardStatusCounts[f.boardStatus] || 0) + 1;
    priorityCounts[f.priority] = (priorityCounts[f.priority] || 0) + 1;
    totalScreenshots += f.screenshots.length;
  }

  const distinctStatuses = Array.isArray(rawData.statuses) && rawData.statuses.length > 0
    ? [...new Set([...rawData.statuses, ...Object.keys(statusCounts)])]
    : Object.keys(statusCounts);

  const distinctBoardStatuses = Array.isArray(rawData.boardStatuses) && rawData.boardStatuses.length > 0
    ? [...new Set([...rawData.boardStatuses, ...Object.keys(boardStatusCounts)])]
    : Object.keys(boardStatusCounts);

  const distinctPriorities = Array.isArray(rawData.priorities) && rawData.priorities.length > 0
    ? [...new Set([...rawData.priorities, ...Object.keys(priorityCounts)])]
    : Object.keys(priorityCounts);

  const model = {
    schemaVersion: '1.0',
    title: isNonEmptyString(rawData.title) ? rawData.title.trim() : '',
    subtitle: isNonEmptyString(rawData.subtitle) ? rawData.subtitle.trim() : '',
    description: isNonEmptyString(rawData.description) ? rawData.description.trim() : '',
    version: rawData.version !== undefined ? rawData.version : 1,
    updatedAt: isNonEmptyString(rawData.updatedAt) ? rawData.updatedAt.trim() : '',
    principles: Array.isArray(rawData.principles)
      ? rawData.principles.filter(isNonEmptyString).map((p) => p.trim())
      : [],
    facets: {
      statuses: distinctStatuses,
      boardStatuses: distinctBoardStatuses,
      priorities: distinctPriorities,
    },
    summary: {
      modules: normalizedModules.length,
      features: allFeatures.length,
      dependencyEdges: edges.length,
      screenshots: totalScreenshots,
      statusCounts,
      boardStatusCounts,
      priorityCounts,
    },
    modules: normalizedModules,
    graph: {
      nodes: allFeatures.map((f) => ({
        id: f.id,
        title: f.title,
        moduleId: f.moduleId,
        moduleTitle: f.moduleTitle,
        status: f.status,
        boardStatus: f.boardStatus,
        priority: f.priority,
        inDegree: f.dependencies.length,
        outDegree: f.dependents.length,
      })),
      edges,
    },
  };

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    model,
  };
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
  validateAndNormalize,
  checkArtifactsConsistency,
};
