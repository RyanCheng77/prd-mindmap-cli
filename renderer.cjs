'use strict';

const { createHash } = require('node:crypto');
const { createValidator } = require('./validate-document.cjs');
const { createEditor } = require('./edit-state.cjs');
const { mountEditor } = require('./editor-ui.cjs');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function mermaidSafeId(id) {
  return String(id || 'node').replace(/[^A-Za-z0-9_]/g, '_');
}

function mermaidSafeLabel(text) {
  return String(text || '')
    .replace(/["`<>[\]{}()#;]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mdEscapeCell(text) {
  return String(text || '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

/**
 * Emit canonical normalized JSON string (deterministic).
 */
function renderResolvedJson(model) {
  return JSON.stringify(model, null, 2) + '\n';
}

/**
 * Emit Mermaid flowchart (.mmd) with module subgraphs and explicit dependency edges.
 */
function renderMermaid(model) {
  const lines = [
    'flowchart LR',
    `  %% ${mermaidSafeLabel(model.title)}`,
  ];

  for (const mod of model.modules) {
    const sgId = `MOD_${mermaidSafeId(mod.id)}`;
    const sgLabel = mermaidSafeLabel(`${mod.id} ${mod.title}`);
    lines.push(`  subgraph ${sgId}["${sgLabel}"]`);
    lines.push('    direction TB');
    for (const f of mod.features) {
      const nid = `N_${mermaidSafeId(f.id)}`;
      const nLabel = mermaidSafeLabel(`${f.id} ${f.title} [${f.status}]`);
      lines.push(`    ${nid}["${nLabel}"]`);
    }
    lines.push('  end');
  }

  if (model.graph.edges.length > 0) {
    lines.push('');
    lines.push('  %% Explicit Dependencies');
    for (const edge of model.graph.edges) {
      lines.push(`  N_${mermaidSafeId(edge.from)} --> N_${mermaidSafeId(edge.to)}`);
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * Emit structured Markdown PRD (.md).
 */
function renderMarkdown(model, options = {}) {
  const stem = options.stem || 'prd-mindmap';
  const statuses = model.facets.statuses;
  const lines = [
    `# ${model.title}`,
    '',
  ];

  if (model.subtitle) lines.push(`> ${model.subtitle}`, '');
  if (model.description) lines.push(model.description, '');

  lines.push(
    `- **版本**：\`v${model.version}\`${model.updatedAt ? ` ｜ **更新日期**：\`${model.updatedAt}\`` : ''}`,
    `- **规模统计**：${model.summary.modules} 个模块 · ${model.summary.features} 个功能节点 · ${model.summary.dependencyEdges} 条显式依赖 · ${model.summary.screenshots} 张截图证据`,
    `- **同源产物**：\`${stem}.html\` · \`${stem}.md\` · \`${stem}.mmd\` · \`${stem}.resolved.json\``,
    ''
  );

  if (model.principles.length > 0) {
    lines.push('## 核心原则', '');
    for (const p of model.principles) {
      lines.push(`- ${p}`);
    }
    lines.push('');
  }

  lines.push('## 1. 模块统计总览', '');
  const headerCols = ['模块', '名称', '节点数', ...statuses, '依赖边（入）'];
  lines.push(`| ${headerCols.map(mdEscapeCell).join(' | ')} |`);
  lines.push(`| ${headerCols.map((_, idx) => (idx >= 2 ? '---:' : '---')).join(' | ')} |`);

  for (const mod of model.modules) {
    const depIn = mod.features.reduce((sum, f) => sum + f.dependencies.length, 0);
    const counts = statuses.map((st) => mod.features.filter((f) => f.status === st).length);
    const row = [
      `**${mod.id}**`,
      mod.title,
      `**${mod.features.length}**`,
      ...counts.map(String),
      String(depIn),
    ];
    lines.push(`| ${row.map(mdEscapeCell).join(' | ')} |`);
  }

  const totalCounts = statuses.map((st) => model.summary.statusCounts[st] || 0);
  const totalRow = [
    '**合计**',
    `共 ${model.summary.modules} 模块`,
    `**${model.summary.features}**`,
    ...totalCounts.map((n) => `**${n}**`),
    `**${model.summary.dependencyEdges}**`,
  ];
  lines.push(`| ${totalRow.map(mdEscapeCell).join(' | ')} |`, '');

  lines.push('## 2. 分模块 PRD 详单', '');

  for (const mod of model.modules) {
    lines.push(`### 模块 ${mod.id}：${mod.title}（${mod.features.length} 项）`, '');
    if (mod.goal) lines.push(`- **模块目标**：${mod.goal}`);
    if (mod.summary) lines.push(`- **模块说明**：${mod.summary}`);
    if (mod.goal || mod.summary) lines.push('');

    for (const f of mod.features) {
      const metaParts = [
        `状态：\`${f.status}\``,
        `入板：\`${f.boardStatus}\``,
      ];
      if (f.priority && f.priority !== '未标注') metaParts.push(`优先级：\`${f.priority}\``);
      if (f.phase) metaParts.push(`切片/阶段：\`${f.phase}\``);
      if (f.owner) metaParts.push(`负责人：\`${f.owner}\``);

      lines.push(`#### [${f.id}] ${f.title}`);
      lines.push(`- **元数据**：${metaParts.join(' ｜ ')}`);
      lines.push(`- **目标与说明**：${f.detail}`);
      lines.push(`- **验收标准**：${f.acceptance || '待补充'}`);
      if (f.risks) lines.push(`- **风险与边界**：${f.risks}`);
      lines.push(`- **前置依赖**：${f.dependencies.length ? f.dependencies.map((d) => `\`${d}\``).join('、') : '无'}`);
      if (f.dependents.length) {
        lines.push(`- **下游影响**：${f.dependents.map((d) => `\`${d}\``).join('、')}`);
      }
      if (f.evidence.length) {
        lines.push(`- **证据链接**：${f.evidence.map((ev) => `[${ev.label}](${ev.path})`).join(' · ')}`);
      }
      if (f.screenshots.length) {
        lines.push(`- **实测截图**（${f.screenshots.length} 张）：`);
        for (const shot of f.screenshots) {
          const shotMeta = [shot.date, shot.scope].filter(Boolean).join(' · ');
          lines.push(`  - **${shot.title}**${shotMeta ? `（${shotMeta}）` : ''}${shot.visualSummary ? ` — ${shot.visualSummary}` : ''}（\`${shot.path}\`）`);
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Emit self-contained, zero-external-link 4-view offline HTML.
 */
function renderHtml(model, options = {}) {
  const stem = options.stem || 'prd-mindmap';
  const payload = safeJsonForScript(model);
  const source = safeJsonForScript(options.source || model);
  const docKey = createHash('sha256').update(stem).update('\0').update(source).digest('hex');
  const metaJson = safeJsonForScript({
    stem, docKey,
    downloadFileName: `${stem}.resolved.json`,
  });

  const subtitleText = model.subtitle || `单一源 JSON 驱动 · ${model.summary.modules} 模块 · ${model.summary.features} 节点 · 离线零外链四视图`;

  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(model.title)}</title>
<style>
:root{
  --bg:#f4f6fb;
  --surface:#ffffff;
  --surface-subtle:#f8fafd;
  --surface-hover:#f1f5fc;
  --border:#dce4f0;
  --border-strong:#c4d2e6;
  --text:#132238;
  --text-secondary:#4a5d78;
  --text-muted:#6c7f99;
  --accent:#3b5bdb;
  --accent-soft:#edf2ff;
  --accent-border:#bac8ff;
  --header-bg:linear-gradient(135deg,#0f1c34 0%,#1a2e52 55%,#243b6b 100%);
  --header-text:#ffffff;
  --header-sub:rgba(232,240,255,.84);
  --shadow-sm:0 1px 3px rgba(15,28,52,.05);
  --shadow-md:0 8px 24px rgba(15,28,52,.08);
  --shadow-lg:0 20px 52px rgba(15,28,52,.22);
  --st-done-bg:#e6f6ee;--st-done-fg:#146642;--st-done-bd:#b7e5ce;
  --st-progress-bg:#e9f1ff;--st-progress-fg:#1d4ed8;--st-progress-bd:#bfd4ff;
  --st-warn-bg:#fff4dd;--st-warn-fg:#925408;--st-warn-bd:#f6d99a;
  --st-planned-bg:#eef2f7;--st-planned-fg:#4c5d75;--st-planned-bd:#d2dce9;
  --st-muted-bg:#f3f4f6;--st-muted-fg:#6b7280;--st-muted-bd:#d8dde6;
  --mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;
  --sans:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI','Microsoft YaHei',sans-serif;
}
[data-theme="dark"]{
  --bg:#0c1322;
  --surface:#131d31;
  --surface-subtle:#19253d;
  --surface-hover:#1f2e4b;
  --border:#263654;
  --border-strong:#364b72;
  --text:#e8eef8;
  --text-secondary:#b4c3db;
  --text-muted:#8598b5;
  --accent:#748ffc;
  --accent-soft:#1d2a4d;
  --accent-border:#4263eb;
  --header-bg:linear-gradient(135deg,#080f1d 0%,#111e38 60%,#19294d 100%);
  --header-text:#f4f7fd;
  --header-sub:rgba(208,221,245,.82);
  --shadow-sm:0 1px 3px rgba(0,0,0,.35);
  --shadow-md:0 8px 24px rgba(0,0,0,.45);
  --shadow-lg:0 20px 56px rgba(0,0,0,.65);
  --st-done-bg:#113126;--st-done-fg:#6ee7b7;--st-done-bd:#1e5b44;
  --st-progress-bg:#17294d;--st-progress-fg:#93c5fd;--st-progress-bd:#2a4a85;
  --st-warn-bg:#38280e;--st-warn-fg:#fcd34d;--st-warn-bd:#694916;
  --st-planned-bg:#1e293b;--st-planned-fg:#cbd5e1;--st-planned-bd:#334155;
  --st-muted-bg:#1f2430;--st-muted-fg:#9ca3af;--st-muted-bd:#374151;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.62 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
code{font-family:var(--mono);font-size:12px;background:var(--surface-subtle);border:1px solid var(--border);padding:1px 5px;border-radius:4px;color:var(--text)}
header.hero{background:var(--header-bg);color:var(--header-text);padding:32px max(20px,calc((100vw - 1440px)/2)) 26px;border-bottom:1px solid var(--border)}
.hero-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.eyebrow{font:600 11px/1.4 var(--mono);letter-spacing:1.8px;text-transform:uppercase;color:#a5b4fc;margin-bottom:6px}
header.hero h1{margin:0 0 8px;font-size:27px;line-height:1.28;letter-spacing:-.01em}
header.hero .sub{margin:0;color:var(--header-sub);max-width:960px;font-size:14px}
.hero-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.hero-btn{background:rgba(255,255,255,.1);color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:8px;padding:7px 12px;font:500 12.5px/1.2 var(--sans);cursor:pointer;transition:background .15s,border-color .15s}
.hero-btn:hover{background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.4)}
.wrap{max-width:1480px;margin:0 auto;padding:20px 20px 44px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:18px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:11px;padding:13px 15px;box-shadow:var(--shadow-sm)}
.stat strong{display:block;font-size:24px;line-height:1.2;color:var(--text);font-variant-numeric:tabular-nums}
.stat span{display:block;font-size:12px;color:var(--text-muted);margin-top:3px}
.panel{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px 20px;box-shadow:var(--shadow-sm)}
.toolbar{position:sticky;top:0;z-index:20;background:var(--surface);padding:10px 0 12px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:10px}
.toolbar-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
input,select,button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border-strong);border-radius:8px;padding:7px 11px;transition:border-color .15s,background .15s,box-shadow .15s}
input[type="search"]{flex:1;min-width:220px}
input:focus,select:focus,button:focus-visible,[tabindex="0"]:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(59,91,219,.2)}
button{cursor:pointer;font-weight:500;font-size:13px}
button:hover{background:var(--surface-hover);border-color:var(--accent)}
button.tab-btn.active,button.toggle-btn.active{background:var(--accent-soft);color:var(--accent);border-color:var(--accent-border);font-weight:600}
.seg-tabs{display:inline-flex;gap:6px;flex-wrap:wrap}
.toolbar-meta{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:10px;font-size:12.5px;color:var(--text-secondary)}
.legend{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;line-height:1.3;padding:2px 8px;border-radius:999px;font-weight:600;border:1px solid var(--border);background:var(--surface-subtle);color:var(--text-secondary);white-space:nowrap}
.badge.st-done{background:var(--st-done-bg);color:var(--st-done-fg);border-color:var(--st-done-bd)}
.badge.st-progress{background:var(--st-progress-bg);color:var(--st-progress-fg);border-color:var(--st-progress-bd)}
.badge.st-warn{background:var(--st-warn-bg);color:var(--st-warn-fg);border-color:var(--st-warn-bd)}
.badge.st-planned{background:var(--st-planned-bg);color:var(--st-planned-fg);border-color:var(--st-planned-bd)}
.badge.st-muted{background:var(--st-muted-bg);color:var(--st-muted-fg);border-color:var(--st-muted-bd)}
.badge.accent{background:var(--accent-soft);color:var(--accent);border-color:var(--accent-border)}
.mono{font-family:var(--mono)}
.hidden{display:none!important}
.empty-state{padding:36px 20px;text-align:center;color:var(--text-muted);background:var(--surface-subtle);border:1px dashed var(--border-strong);border-radius:12px;margin-top:14px}
.empty-state strong{display:block;color:var(--text);margin-bottom:6px;font-size:15px}

/* View 1: Mindmap Cards */
.root-node{max-width:620px;margin:18px auto 22px;padding:14px 20px;border-radius:12px;background:var(--accent-soft);border:1.5px solid var(--accent-border);text-align:center}
.root-node strong{display:block;font-size:17px;color:var(--text)}
.root-node small{display:block;font-size:12px;color:var(--text-secondary);margin-top:4px}
.tree{border-left:2px solid var(--border-strong);margin-left:18px;padding-left:22px}
.branch{position:relative;margin:16px 0}
.branch:before{content:'';position:absolute;left:-24px;top:21px;width:23px;border-top:2px solid var(--border-strong)}
.branch>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:11px 14px;border-radius:10px;background:var(--surface-subtle);border:1px solid var(--border);font-weight:650;font-size:15px;color:var(--text)}
.branch>summary::-webkit-details-marker{display:none}
.branch>summary:hover{background:var(--surface-hover);border-color:var(--accent-border)}
.branch>summary .twist{width:18px;height:18px;border-radius:5px;display:inline-grid;place-items:center;background:var(--accent-soft);color:var(--accent);font:700 13px/1 var(--mono);flex-shrink:0}
.branch:not([open])>summary .twist::after{content:'+'}
.branch[open]>summary .twist::after{content:'-'}
.branch>summary .mod-id{font:700 12px/1 var(--mono);padding:3px 7px;border-radius:6px;background:var(--accent);color:#fff}
.branch>summary .mod-count{margin-left:auto;font-size:12px;font-weight:500;color:var(--text-muted)}
.branch>summary [data-rename-module],.branch>summary .mod-count{flex-shrink:0;white-space:nowrap}
.mod-goal{margin:8px 0 0 18px;padding:8px 12px;border-left:3px solid var(--accent);background:var(--surface-subtle);border-radius:0 8px 8px 0;font-size:12.5px;color:var(--text-secondary)}
.leaves{margin:10px 0 12px 18px;padding-left:16px;border-left:2px solid var(--border);display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px}
.leaf{background:var(--surface);border:1px solid var(--border);border-radius:11px;padding:13px 14px;cursor:pointer;display:flex;flex-direction:column;gap:6px;transition:border-color .15s,box-shadow .15s,transform .12s}
.leaf:hover{border-color:var(--accent);box-shadow:var(--shadow-md);transform:translateY(-1px)}
.leaf.highlighted{border-color:var(--accent);box-shadow:0 0 0 3px rgba(59,91,219,.24)}
.leaf-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.leaf-id{font:700 12px/1.2 var(--mono);color:var(--accent)}
.leaf-title{font-size:14.5px;font-weight:650;color:var(--text);line-height:1.38}
.leaf-desc{margin:0;font-size:12.5px;color:var(--text-secondary);line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.leaf-foot{margin-top:auto;padding-top:8px;border-top:1px solid var(--border);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mini-btn{padding:3px 8px;font-size:11.5px;border-radius:6px;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text-secondary)}
.mini-btn:hover{background:var(--accent-soft);color:var(--accent);border-color:var(--accent-border)}
.card-extra{margin-top:8px;padding-top:10px;border-top:1px dashed var(--border-strong);font-size:12.5px;display:flex;flex-direction:column;gap:8px;cursor:default}
.spec-box{background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:8px 10px}
.spec-box strong{display:block;font-size:11px;color:var(--accent);margin-bottom:3px;letter-spacing:.3px}
.spec-box p{margin:0;white-space:pre-wrap;color:var(--text)}

/* View 2: PRD Document View */
.prd-list{display:flex;flex-direction:column;gap:18px;margin-top:14px}
.prd-mod{border:1px solid var(--border);border-radius:12px;overflow:hidden;background:var(--surface)}
.prd-mod-head{padding:14px 18px;background:var(--surface-subtle);border-bottom:1px solid var(--border)}
.prd-mod-head h3{margin:0 0 4px;font-size:17px;color:var(--text)}
.prd-mod-head p{margin:0;font-size:13px;color:var(--text-secondary)}
.prd-items{padding:14px 18px;display:flex;flex-direction:column;gap:14px}
.prd-item{border:1px solid var(--border);border-radius:10px;padding:15px;background:var(--surface)}
.prd-item.highlighted{border-color:var(--accent);box-shadow:0 0 0 3px rgba(59,91,219,.22)}
.prd-item-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-bottom:10px;margin-bottom:10px;border-bottom:1px solid var(--border)}
.prd-item-top h4{margin:0;font-size:15.5px;color:var(--text);margin-right:auto}
.prd-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.prd-cell{background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:10px 12px;font-size:13px}
.prd-cell.full{grid-column:1 / -1}
.prd-cell strong.lbl{display:block;font-size:11.5px;color:var(--accent);margin-bottom:4px}
.prd-cell p{margin:0;white-space:pre-wrap}

/* View 3: Table View */
.table-wrap{overflow:auto;margin-top:14px;border:1px solid var(--border);border-radius:11px}
table.slice-table{width:100%;border-collapse:collapse;min-width:980px;background:var(--surface)}
.slice-table th,.slice-table td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top;font-size:12.5px}
.slice-table th{background:var(--surface-subtle);color:var(--text-secondary);font-weight:650;position:sticky;top:0;z-index:2}
.slice-table th:first-child,.slice-table td:first-child{white-space:nowrap}
.slice-table tbody tr{transition:background .12s}
.slice-table tbody tr:hover{background:var(--surface-hover)}
.row-link{background:none;border:none;padding:0;color:var(--text);font-weight:650;text-align:left;cursor:pointer}
.row-link:hover{color:var(--accent);background:none;text-decoration:underline}

/* View 4: Dependency Graph View */
.graph-wrap{margin-top:14px}
.graph-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;font-size:12.5px;color:var(--text-secondary)}
.graph-layout{display:grid;grid-template-columns:310px 1fr;gap:14px;align-items:start}
.graph-card{min-width:0;overflow-wrap:anywhere;background:var(--surface-subtle);border:1px solid var(--border);border-radius:11px;padding:13px}
.graph-list{max-height:600px;overflow-y:auto;display:flex;flex-direction:column;gap:7px;margin-top:8px}
.graph-item{border:1px solid var(--border);border-radius:8px;padding:9px 10px;background:var(--surface);cursor:pointer;text-align:left;width:100%;display:block}
.graph-item:hover,.graph-item.active{border-color:var(--accent);background:var(--accent-soft)}
.graph-item-top{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:3px}
.graph-stage{border:1px solid var(--border);border-radius:10px;background:var(--surface);overflow:auto;margin:10px 0}
.graph-stage svg{display:block;width:100%;min-height:300px}
.graph-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}
.subcard{background:var(--surface);border:1px solid var(--border);border-radius:9px;padding:11px 12px}
.subcard h4{margin:0 0 8px;font-size:13px;color:var(--text)}
.chip-list{display:flex;flex-wrap:wrap;gap:6px}
.dep-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:7px;border:1px solid var(--border-strong);background:var(--surface-subtle);color:var(--text);font-size:12px;cursor:pointer}
.dep-chip:hover{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}

/* Drawer */
.drawer-backdrop{position:fixed;inset:0;z-index:80;background:rgba(12,19,34,.45);backdrop-filter:blur(2px)}
.drawer-backdrop[hidden]{display:none}
.drawer{position:fixed;top:0;right:0;bottom:0;z-index:90;width:min(580px,100vw);background:var(--surface);border-left:1px solid var(--border);box-shadow:var(--shadow-lg);display:flex;flex-direction:column}
.drawer[hidden]{display:none}
.drawer-head{padding:16px 20px;border-bottom:1px solid var(--border);display:flex;align-items:flex-start;justify-content:space-between;gap:12px;background:var(--surface-subtle)}
.drawer-head h2{margin:4px 0 0;font-size:18px;line-height:1.35;color:var(--text)}
.drawer-body{flex:1;overflow-y:auto;padding:18px 20px;display:flex;flex-direction:column;gap:14px}
.drawer-sec{background:var(--surface-subtle);border:1px solid var(--border);border-radius:10px;padding:12px 14px}
.drawer-sec h3{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.4px;color:var(--accent)}
.drawer-sec p{margin:0;white-space:pre-wrap;font-size:13.5px;line-height:1.65;color:var(--text)}
.ev-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ev-list a{word-break:break-all;font-size:13px}

/* Screenshots & Lightbox */
.shot-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:9px;margin-top:6px}
.shot-thumb{border:1px solid var(--border);border-radius:9px;background:var(--surface);padding:6px;text-align:left;display:flex;flex-direction:column;gap:4px;cursor:pointer}
.shot-thumb:hover{border-color:var(--accent);box-shadow:var(--shadow-sm)}
.shot-thumb img{width:100%;aspect-ratio:16/10;object-fit:cover;object-position:top center;border-radius:6px;background:var(--surface-subtle);display:block}
.shot-thumb strong{font-size:11.5px;color:var(--text);line-height:1.3}
.shot-thumb small{font-size:10.5px;color:var(--text-muted);line-height:1.3}
.shot-empty{padding:12px 14px;border-radius:8px;border:1px dashed var(--border-strong);background:var(--surface);color:var(--text-muted);font-size:12.5px}
.lightbox{position:fixed;inset:0;z-index:120;background:rgba(10,16,30,.82);backdrop-filter:blur(5px);display:none;align-items:center;justify-content:center;padding:18px}
.lightbox.open{display:flex}
.lightbox-card{width:min(1120px,100%);max-height:92vh;background:var(--surface);border:1px solid var(--border);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;box-shadow:var(--shadow-lg)}
.lightbox-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid var(--border)}
.lightbox-head h4{margin:0;font-size:14.5px;color:var(--text)}
.lightbox-head small{display:block;font-size:12px;color:var(--text-muted);margin-top:2px}
.lightbox-body{flex:1;min-height:0;overflow:auto;padding:14px;background:var(--surface-subtle);display:grid;place-items:center}
.lightbox-body img{max-width:100%;max-height:76vh;object-fit:contain;border-radius:8px}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.shot-thumb strong,.shot-thumb small,.lightbox-head h4,.lightbox-head small{overflow-wrap:anywhere}
@media(max-width:680px){.lightbox{padding:8px}.lightbox-card{max-height:94dvh}.lightbox-head{padding:10px;align-items:flex-start}.lightbox-body{padding:8px}.shot-gallery{grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr))}}

footer.page-foot{margin-top:18px;font-size:12px;color:var(--text-muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}

@media(max-width:1080px){
  .leaves{grid-template-columns:repeat(2,minmax(0,1fr))}
  .graph-layout,.graph-cols,.prd-grid{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:680px){
  .leaves{grid-template-columns:1fr}
  .tree{margin-left:0;padding-left:14px}
  .branch:before{left:-16px;width:15px}
  header.hero h1{font-size:22px}
}
.wrap,.drawer,dialog,header{overflow-wrap:anywhere}
.toolbar-row select,.branch>summary>*{min-width:0;max-width:100%}
.badge{white-space:normal}
.leaf-title{cursor:text}
.leaf .lineage{color:var(--text-secondary);margin:0;font-size:12px}
.detailed .leaf-desc{-webkit-line-clamp:unset;white-space:pre-wrap}
.edit-actions{display:flex;flex-wrap:wrap;gap:6px}
.edit-form{display:grid;gap:10px}
.edit-form label,dialog label{display:grid;gap:4px}
textarea{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border-strong);border-radius:8px;padding:8px;resize:vertical;width:100%}
dialog{color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:14px;width:min(680px,calc(100% - 24px));max-height:90dvh;box-shadow:var(--shadow-lg)}
dialog::backdrop{background:rgba(12,19,34,.55)}
dialog h2{margin-top:0}
dialog .edit-actions{margin-top:10px}
dialog input{max-width:100%}
.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:10px}
.compare pre{white-space:pre-wrap;margin:4px 0;overflow-wrap:anywhere}
#editFeedback{flex-basis:100%;font-size:12px;color:var(--text-secondary);white-space:pre-line}
#editFeedback:empty,#featureEditError:empty,#titleError:empty{display:none}
@media(max-width:680px){
  .toolbar{position:static}
  .branch>summary{gap:6px;padding-inline:8px}
  .branch>summary .mod-id{flex-shrink:0;white-space:nowrap}
  input[type="search"]{min-width:0;flex-basis:100%}
  .leaves{grid-template-columns:minmax(0,1fr);margin-left:5px;padding-left:8px}
}
</style>
</head>
<body>
<header class="hero">
  <div class="hero-top">
    <div>
      <div class="eyebrow">PRD MINDMAP · SINGLE SOURCE OF TRUTH · OFFLINE</div>
      <h1>${escapeHtml(model.title)}</h1>
      <p class="sub">${escapeHtml(subtitleText)}</p>
    </div>
    <div class="hero-actions">
      <button type="button" class="hero-btn" id="themeBtn" aria-label="切换明暗主题">切换暗色</button>
      <button type="button" class="hero-btn" id="exportBtn">导出规范化 JSON</button>
      <button type="button" class="hero-btn" id="exportSource">导出源 JSON</button>
    </div>
  </div>
</header>

<main class="wrap">
  <section class="stats" id="stats" aria-label="统计摘要"></section>

  <section class="panel">
    <div class="toolbar">
      <div class="toolbar-row">
        <input id="q" type="search" placeholder="搜索编号、名称、说明或来源…" aria-label="关键词搜索">
        <select id="modFilter" aria-label="模块筛选"></select>
        <select id="statusFilter" aria-label="状态筛选"></select>
        <select id="tierFilter" aria-label="入板与优先级筛选"></select>
        <button type="button" id="resetBtn">重置筛选</button>
      </div>
      <div class="toolbar-row">
        <div class="seg-tabs" role="tablist" aria-label="视图切换">
          <button type="button" class="tab-btn active" id="tabMap" role="tab" aria-selected="true" data-view="map">① 导图卡片</button>
          <button type="button" class="tab-btn" id="tabPrd" role="tab" aria-selected="false" data-view="prd">② PRD 详单</button>
          <button type="button" class="tab-btn" id="tabTable" role="tab" aria-selected="false" data-view="table">③ 入板/切片表</button>
          <button type="button" class="tab-btn" id="tabGraph" role="tab" aria-selected="false" data-view="graph">④ 关系网视图</button>
        </div>
        <div id="mapActions" style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto">
          <button type="button" class="toggle-btn" id="expandCardsBtn">展开全部卡片</button>
          <button type="button" id="densityBtn" aria-pressed="false">详尽卡片</button>
          <button type="button" id="openModsBtn">展开模块</button>
          <button type="button" id="closeModsBtn">收起模块</button>
        </div>
      </div>
    </div>

    <div class="toolbar-row edit-actions" style="margin-top:12px">
      <button type="button" id="undoEdit">撤销</button>
      <button type="button" id="redoEdit">重做</button>
      <button type="button" id="mergeOpen">非覆盖合并</button>
      <button type="button" id="viewConflicts" hidden></button>
      <button type="button" id="resetSource">重置回构建基准</button>
      <div id="editFeedback" role="status"></div>
    </div>
    <div class="toolbar-meta">
      <div id="count" aria-live="polite"></div>
      <div class="legend" id="legend"></div>
    </div>

    <div id="viewMap"></div>
    <div id="viewPrd" class="hidden"></div>
    <div id="viewTable" class="hidden"></div>
    <div id="viewGraph" class="hidden"></div>
  </section>

  <footer class="page-foot">
    <span>版本 v${escapeHtml(model.version)}${model.updatedAt ? ' · 更新 ' + escapeHtml(model.updatedAt) : ''} · 零外链纯离线 HTML</span>
    <span>快捷键：聚焦卡片后按 Enter 新增同级、Tab 新增子节点、空格展开预览 · Shift+Tab 向前移动焦点</span>
  </footer>
</main>

<div class="drawer-backdrop" id="drawerBackdrop" hidden></div>
<aside class="drawer" id="drawer" hidden role="dialog" aria-modal="true" aria-labelledby="drawerTitle">
  <div class="drawer-head">
    <div>
      <div id="drawerNav" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"></div>
      <h2 id="drawerTitle"></h2>
    </div>
    <button type="button" id="drawerClose" aria-label="关闭详情抽屉">关闭 (Esc)</button>
  </div>
  <div class="drawer-body" id="drawerBody"></div>
</aside>

<div class="lightbox" id="evLightbox" role="dialog" aria-modal="true" aria-labelledby="lbTitle">
  <div class="lightbox-card">
    <div class="lightbox-head">
      <div>
        <h4 id="lbTitle"></h4>
        <small id="lbMeta"></small>
        <small id="lbSummary"></small>
      </div>
      <button type="button" id="lbClose" aria-label="关闭截图灯箱">关闭 (Esc)</button>
    </div>
    <div class="lightbox-body">
      <img id="lbImg" alt="">
    </div>
  </div>
</div>

<dialog id="titleDialog" aria-labelledby="titleDialogHeading">
  <h2 id="titleDialogHeading"></h2>
  <form id="titleForm">
    <label>标题<input id="nodeTitleInput" autofocus required></label>
    <p id="titleError" role="status"></p>
    <div class="edit-actions"><button type="submit">保存标题</button><button type="button" id="cancelTitle">取消</button></div>
  </form>
</dialog>
<dialog id="mergeDialog" aria-labelledby="mergeHeading">
  <h2 id="mergeHeading">非覆盖合并</h2>
  <label>选取候选 JSON<input type="file" id="mergeFile" accept=".json,application/json"></label>
  <label>或粘贴候选 JSON<textarea id="mergeText" rows="6"></textarea></label>
  <div class="edit-actions">
    <button type="button" id="previewMerge">预览合并</button>
    <button type="button" id="applyMerge" disabled>确认合并</button>
    <button type="button" id="mergeClose">关闭</button>
  </div>
  <div id="mergePreview" aria-live="polite"></div>
</dialog>
<dialog id="conflictDialog" aria-labelledby="conflictHeading">
  <h2 id="conflictHeading">待讨论</h2><div id="conflictList"></div>
  <button type="button" id="closeConflicts">关闭</button>
</dialog>
<script id="prd-source" type="application/json">${source}</script>
<script id="prd-data" type="application/json">${payload}</script>
<script id="prd-meta" type="application/json">${metaJson}</script>
<script>
(function () {
  'use strict';
  let model = JSON.parse(document.getElementById('prd-data').textContent);
  const appMeta = JSON.parse(document.getElementById('prd-meta').textContent);
  let allFeatures = model.modules.flatMap((m) => m.features);
  let featureById = new Map(allFeatures.map((f) => [f.id, f]));
  const baseline = JSON.parse(document.getElementById('prd-source').textContent);
  const assets = {
    evidence: new Set(allFeatures.flatMap((f) => f.evidence.map((entry) => entry.path))),
    screenshots: new Set(allFeatures.flatMap((f) => f.screenshots.map((entry) => entry.path))),
  };
  const { validateAndNormalize, DEFAULT_STATUSES } = (${createValidator.toString()})((file, id, screenshot, errors) => {
    if (!assets[screenshot ? 'screenshots' : 'evidence'].has(file)) {
      errors.push(id + ' 的附件路径未在构建时校验，请在源 JSON 中添加后重新构建。');
    }
  });
  const storageKey = 'prd-mindmap:' + appMeta.docKey + ':' + encodeURIComponent(location.pathname) + ':v1';
  let saved;
  let storageWarning = '';
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    storageWarning = '无法读取此浏览器的保存记录。';
  }
  const editor = (${createEditor.toString()})(baseline, validateAndNormalize, saved);


  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const safeHref = (raw) => {
    const val = String(raw || '').trim();
    const clean = val.replace(/[\\x00-\\x20]/g, '');
    if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || /^[\\/]/.test(clean) || clean.includes(String.fromCharCode(92))) return '#';
    return val;
  };

  function statusTone(status) {
    const s = String(status || '').toLowerCase();
    if (/已完成|已验收|done/.test(s)) return 'st-done';
    if (/已有实现|进行中|in-progress/.test(s)) return 'st-progress';
    if (/待确认|局部|partial|tbd/.test(s)) return 'st-warn';
    if (/暂不做|已废弃|deferred|deprecated/.test(s)) return 'st-muted';
    return 'st-planned';
  }

  let currentView = 'map';
  let expandAllCards = false;
  const collapsedNodes = new Set();
  const collapsedModules = new Set();
  let graphMode = 'focus'; // 'focus' | 'all'
  let graphOnlyLinked = false;
  const firstLinked = allFeatures.find((f) => f.dependencies.length > 0 || f.dependents.length > 0);
  let selectedGraphId = firstLinked ? firstLinked.id : (allFeatures[0] ? allFeatures[0].id : '');
  let drawerHistory = [];
  let activeDrawerId = '';

  const qInput = document.getElementById('q');
  const modFilter = document.getElementById('modFilter');
  const statusFilter = document.getElementById('statusFilter');
  const tierFilter = document.getElementById('tierFilter');
  const resetBtn = document.getElementById('resetBtn');
  const countEl = document.getElementById('count');
  const legendEl = document.getElementById('legend');
  const viewMap = document.getElementById('viewMap');
  const viewPrd = document.getElementById('viewPrd');
  const viewTable = document.getElementById('viewTable');
  const viewGraph = document.getElementById('viewGraph');
  const mapActions = document.getElementById('mapActions');
  const drawer = document.getElementById('drawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const drawerTitle = document.getElementById('drawerTitle');
  const drawerNav = document.getElementById('drawerNav');
  const drawerBody = document.getElementById('drawerBody');
  const lightbox = document.getElementById('evLightbox');

  // Populate Stats
  function initStatsAndFilters() {
    const statCards = [
      [model.summary.modules, '功能模块'],
      [model.summary.features, '需求节点'],
      [model.summary.dependencyEdges, '显式依赖边'],
    ];
    for (const st of model.facets.statuses) {
      statCards.push([model.summary.statusCounts[st] || 0, st]);
    }
    document.getElementById('stats').innerHTML = statCards
      .map(([n, label]) => '<div class="stat"><strong>' + esc(n) + '</strong><span>' + esc(label) + '</span></div>')
      .join('');

    legendEl.innerHTML = model.facets.statuses
      .map((st) => '<span class="badge ' + statusTone(st) + '">' + esc(st) + '</span>')
      .join('');

    modFilter.innerHTML = '<option value="">全部模块 (' + model.modules.length + ')</option>' +
      model.modules.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.id + ' · ' + m.title + ' (' + m.features.length + ')') + '</option>').join('');

    statusFilter.innerHTML = '<option value="">全部状态</option>' +
      model.facets.statuses.map((st) => '<option value="' + esc(st) + '">' + esc(st + ' (' + (model.summary.statusCounts[st] || 0) + ')') + '</option>').join('');

    const boardOptions = Array.from(new Set(['已入板', '待入板', '暂不入板', '未标注', ...model.facets.boardStatuses]));
    const prioOptions = Array.from(new Set(['P0', 'P1', 'P2', 'P3', ...model.facets.priorities.filter((p) => p !== '未标注')]));
    tierFilter.innerHTML =
      '<option value="">全部入板 / 优先级</option>' +
      '<optgroup label="入板状态">' +
        boardOptions.map((b) => '<option value="board:' + esc(b) + '">入板：' + esc(b) + ' (' + (model.summary.boardStatusCounts[b] || 0) + ')</option>').join('') +
      '</optgroup>' +
      '<optgroup label="优先级">' +
        prioOptions.map((p) => '<option value="prio:' + esc(p) + '">优先级：' + esc(p) + ' (' + (model.summary.priorityCounts[p] || 0) + ')</option>').join('') +
      '</optgroup>';
  }

  function matchesFeature(f, modTitle, q, modVal, stVal, tierVal) {
    if (modVal && f.moduleId !== modVal) return false;
    if (stVal && f.status !== stVal) return false;
    if (tierVal) {
      if (tierVal.startsWith('board:') && f.boardStatus !== tierVal.slice(6)) return false;
      if (tierVal.startsWith('prio:') && f.priority !== tierVal.slice(5)) return false;
    }
    if (q) {
      const hay = [
        f.id, f.title, f.moduleId, modTitle, f.status, f.boardStatus, f.priority,
        f.phase, f.owner, f.detail, f.notes, f.source, f.acceptance, f.risks,
        f.dependencies.join(' '),
        f.evidence.map((ev) => ev.path + ' ' + ev.label).join(' '),
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function getFilteredData() {
    const q = qInput.value.trim().toLowerCase();
    const modVal = modFilter.value;
    const stVal = statusFilter.value;
    const tierVal = tierFilter.value;
    const modules = model.modules
      .map((m) => ({
        ...m,
        features: m.features.filter((f) => matchesFeature(f, m.title, q, modVal, stVal, tierVal)),
      }))
      .filter((m) => m.features.length > 0);
    const features = modules.flatMap((m) => m.features);
    return { q, modVal, stVal, tierVal, modules, features };
  }

  function renderDepChips(ids, emptyText) {
    if (!ids || !ids.length) return '<span style="color:var(--text-muted);font-size:12px">' + esc(emptyText) + '</span>';
    return '<div class="chip-list">' + ids.map((id) => {
      const target = featureById.get(id);
      const label = target ? (id + ' ' + target.title) : id;
      return '<button type="button" class="dep-chip" data-jump-node="' + esc(id) + '"><span class="mono">' + esc(id) + '</span><span>' + esc(target ? target.title : '') + '</span></button>';
    }).join('') + '</div>';
  }

  function renderShotGallery(f, showEmptyBox) {
    const shots = Array.isArray(f.screenshots) ? f.screenshots : [];
    if (!shots.length) {
      return showEmptyBox
        ? '<div class="shot-empty">暂无实测截图证据。可在源 JSON 的 <code>screenshots</code> 字段登记本地相对路径后重新生成。</div>'
        : '';
    }
    return '<div class="shot-gallery">' + shots.map((shot) => {
      const href = safeHref(shot.path);
      const meta = [shot.date, shot.scope].filter(Boolean).join(' · ');
      return '<button type="button" class="shot-thumb" data-lb-src="' + esc(href) + '" data-lb-title="' + esc(shot.title) + '" data-lb-meta="' + esc(meta) + '" data-lb-path="' + esc(shot.path) + '" data-lb-summary="' + esc(shot.visualSummary || '') + '">' +
        '<img src="' + esc(href) + '" alt="' + esc(shot.title) + '" loading="lazy">' +
        '<strong>' + esc(shot.title) + '</strong>' +
        (meta ? '<small>' + esc(meta) + '</small>' : '') +
      '</button>';
    }).join('') + '</div>';
  }

  function renderCardExtra(f) {
    return '<div class="card-extra' + (expandAllCards ? '' : ' hidden') + '">' +
      '<div class="spec-box"><strong>目标与说明</strong><p>' + esc(f.detail) + '</p></div>' +
      '<div class="spec-box"><strong>验收标准</strong><p>' + esc(f.acceptance || '待补充验收口径') + '</p></div>' +
      (f.risks ? '<div class="spec-box"><strong>风险与边界</strong><p>' + esc(f.risks) + '</p></div>' : '') +
      '<div class="spec-box"><strong>前置依赖 (' + f.dependencies.length + ')</strong>' + renderDepChips(f.dependencies, '无前置依赖') + '</div>' +
      (f.evidence.length ? '<div class="spec-box"><strong>依据与证据</strong>' + f.evidence.map((ev) => '<div><a href="' + esc(safeHref(ev.path)) + '">' + esc(ev.label) + '</a></div>').join('') + '</div>' : '') +
      (f.screenshots.length ? '<div class="spec-box"><strong>实测截图 (' + f.screenshots.length + ')</strong>' + renderShotGallery(f, false) + '</div>' : '') +
    '</div>';
  }

  function hiddenByParent(feature) {
    let parentId = feature.mindmapParentId;
    while (parentId) {
      if (collapsedNodes.has(parentId)) return true;
      parentId = featureById.get(parentId)?.mindmapParentId;
    }
    return false;
  }

  function renderMapView(state) {
    if (!state.modules.length) {
      viewMap.innerHTML = '<div class="empty-state"><strong>没有匹配的节点</strong>请调整关键词或三维筛选条件，或点击「重置筛选」。</div>';
      return;
    }
    viewMap.innerHTML =
      '<div class="root-node"><strong data-root-title>' + esc(model.title) + '</strong><small>当前命中 ' + state.modules.length + ' 模块 · ' + state.features.length + ' 节点（双击节点标题可编辑）</small><button type="button" data-rename-root>编辑根标题</button></div>' +
      '<div class="tree">' +
      state.modules.map((m) =>
        '<details class="branch" data-module="' + esc(m.id) + '"' + (collapsedModules.has(m.id) ? '' : ' open') + '>' +
          '<summary><span class="twist" aria-hidden="true"></span><span class="mod-id">' + esc(m.id) + '</span><span data-module-title>' + esc(m.title) + '</span><span class="mod-count">' + m.features.length + ' 项</span>' +
          '<button type="button" class="mini-btn" data-rename-module>编辑模块标题</button></summary>' +
          (m.goal ? '<div class="mod-goal"><strong>模块目标：</strong>' + esc(m.goal) + '</div>' : '') +
          '<div class="leaves">' +
          m.features.filter((f) => !hiddenByParent(f)).map((f) => {
            const depTotal = f.dependencies.length + f.dependents.length;
            const summary = [f.detail === f.title ? '' : f.detail, f.notes].filter(Boolean).join(' · ');
            return '<article class="leaf" tabindex="0" role="button" aria-expanded="' + String(expandAllCards) + '" data-feature-id="' + esc(f.id) + '">' +
              '<div class="leaf-head">' +
                '<span class="leaf-id">' + esc(f.id) + '</span>' +
                '<span class="badge ' + statusTone(f.status) + '">' + esc(f.status) + '</span>' +
                (f.boardStatus && f.boardStatus !== '未标注' ? '<span class="badge">' + esc(f.boardStatus) + '</span>' : '') +
                (f.priority && f.priority !== '未标注' ? '<span class="badge accent">' + esc(f.priority) + '</span>' : '') +
                (depTotal ? '<span class="badge accent">依赖 ' + f.dependencies.length + '/' + f.dependents.length + '</span>' : '') +
                (f.screenshots.length ? '<span class="badge">图 ' + f.screenshots.length + '</span>' : '') +
              '</div>' +
              '<div class="leaf-title">' + esc(f.title) + '</div>' +
              (f.mindmapParentId ? '<p class="lineage">↳ ' + esc(featureById.get(f.mindmapParentId)?.title) + '</p>' : '') +
              (summary ? '<p class="leaf-desc">' + esc(summary) + '</p>' : '') +
              (f.source ? '<p class="lineage">来源：' + esc(f.source) + '</p>' : '') +
              (editor.current().conflicts.some((conflict) => conflict.id === f.id) ? '<span class="badge st-warn">待讨论</span>' : '') +
              '<div class="leaf-foot">' +
                '<button type="button" class="mini-btn" data-rename>改标题</button>' +
                '<button type="button" class="mini-btn" data-add-child>加子节点</button>' +
                '<button type="button" class="mini-btn" data-add-sibling>加同级</button>' +
                (allFeatures.some((item) => item.mindmapParentId === f.id)
                  ? '<button type="button" class="mini-btn" data-collapse-node aria-expanded="' +
                    String(!collapsedNodes.has(f.id)) + '">' + (collapsedNodes.has(f.id) ? '展开子节点' : '折叠子节点') + '</button>'
                  : '') +
                '<button type="button" class="mini-btn" data-toggle-card="' + esc(f.id) + '">' + (expandAllCards ? '收起预览' : '展开预览') + '</button>' +
                '<button type="button" class="mini-btn" data-open-drawer="' + esc(f.id) + '">详情抽屉</button>' +
                '<button type="button" class="mini-btn" data-jump-graph="' + esc(f.id) + '">关系网 ↗</button>' +
              '</div>' +
              renderCardExtra(f) +
            '</article>';
          }).join('') +
          '</div>' +
        '</details>'
      ).join('') +
      '</div>';
  }

  function renderPrdView(state) {
    if (!state.modules.length) {
      viewPrd.innerHTML = '<div class="empty-state"><strong>没有匹配的 PRD 条目</strong>请调整筛选条件。</div>';
      return;
    }
    viewPrd.innerHTML = '<div class="prd-list">' + state.modules.map((m) =>
      '<section class="prd-mod">' +
        '<div class="prd-mod-head"><h3>模块 ' + esc(m.id) + '：' + esc(m.title) + '（' + m.features.length + ' 项）</h3>' +
        (m.goal ? '<p>' + esc(m.goal) + '</p>' : '') + '</div>' +
        '<div class="prd-items">' +
        m.features.map((f) => {
          const extraPrd = f.prd && typeof f.prd === 'object' ? Object.entries(f.prd).filter(([, v]) => v) : [];
          return '<article class="prd-item" id="prd-' + esc(f.id) + '">' +
            '<div class="prd-item-top">' +
              '<h4><span class="mono" style="color:var(--accent)">[' + esc(f.id) + ']</span> ' + esc(f.title) + '</h4>' +
              '<span class="badge ' + statusTone(f.status) + '">' + esc(f.status) + '</span>' +
              '<span class="badge">入板：' + esc(f.boardStatus) + '</span>' +
              (f.priority !== '未标注' ? '<span class="badge accent">' + esc(f.priority) + '</span>' : '') +
              '<button type="button" class="mini-btn" data-open-drawer="' + esc(f.id) + '">抽屉查看</button>' +
              '<button type="button" class="mini-btn" data-jump-graph="' + esc(f.id) + '">关系网 ↗</button>' +
            '</div>' +
            '<div class="prd-grid">' +
              '<div class="prd-cell full"><strong class="lbl">目标与说明</strong><p>' + esc(f.detail) + '</p></div>' +
              '<div class="prd-cell"><strong class="lbl">验收标准</strong><p>' + esc(f.acceptance || '待补充验收口径') + '</p></div>' +
              '<div class="prd-cell"><strong class="lbl">风险与边界</strong><p>' + esc(f.risks || '暂无单独记录风险/边界') + '</p></div>' +
              '<div class="prd-cell"><strong class="lbl">前置依赖 (' + f.dependencies.length + ')</strong>' + renderDepChips(f.dependencies, '无前置依赖') + '</div>' +
              '<div class="prd-cell"><strong class="lbl">下游影响 (' + f.dependents.length + ')</strong>' + renderDepChips(f.dependents, '暂无下游依赖') + '</div>' +
              extraPrd.map(([k, v]) => '<div class="prd-cell"><strong class="lbl">' + esc(k) + '</strong><p>' + esc(typeof v === 'string' ? v : JSON.stringify(v)) + '</p></div>').join('') +
              '<div class="prd-cell full"><strong class="lbl">依据与证据 (' + f.evidence.length + ')</strong>' +
                (f.evidence.length
                  ? '<ul class="ev-list">' + f.evidence.map((ev) => '<li><a href="' + esc(safeHref(ev.path)) + '">' + esc(ev.label) + '</a></li>').join('') + '</ul>'
                  : '<span style="color:var(--text-muted)">暂无证据链接</span>') +
              '</div>' +
              '<div class="prd-cell full"><strong class="lbl">实测截图证据 (' + f.screenshots.length + ')</strong>' + renderShotGallery(f, true) + '</div>' +
            '</div>' +
          '</article>';
        }).join('') +
        '</div>' +
      '</section>'
    ).join('') + '</div>';
  }

  function renderTableView(state) {
    if (!state.features.length) {
      viewTable.innerHTML = '<div class="empty-state"><strong>没有匹配的表格记录</strong>请调整筛选条件。</div>';
      return;
    }
    viewTable.innerHTML =
      '<div class="table-wrap"><table class="slice-table"><thead><tr>' +
        '<th style="width:78px">编号</th>' +
        '<th style="width:210px">功能与模块</th>' +
        '<th style="width:128px">状态</th>' +
        '<th style="width:120px">入板 / 优先级</th>' +
        '<th style="width:180px">依赖关系</th>' +
        '<th>目标说明与验收口径</th>' +
        '<th style="width:210px">证据</th>' +
      '</tr></thead><tbody>' +
      state.features.map((f) =>
        '<tr>' +
          '<td><button type="button" class="row-link mono" data-open-drawer="' + esc(f.id) + '">' + esc(f.id) + '</button></td>' +
          '<td><button type="button" class="row-link" data-open-drawer="' + esc(f.id) + '">' + esc(f.title) + '</button><div style="font-size:11.5px;color:var(--text-muted);margin-top:3px">' + esc(f.moduleId + ' · ' + f.moduleTitle) + '</div></td>' +
          '<td><span class="badge ' + statusTone(f.status) + '">' + esc(f.status) + '</span></td>' +
          '<td><div>' + esc(f.boardStatus) + '</div><div style="font-size:11.5px;color:var(--text-muted)">' + esc(f.priority) + '</div></td>' +
          '<td>' +
            (f.dependencies.length ? '<div style="margin-bottom:4px"><small style="color:var(--text-muted)">前置：</small>' + renderDepChips(f.dependencies, '') + '</div>' : '') +
            (f.dependents.length ? '<div><small style="color:var(--text-muted)">下游：</small>' + renderDepChips(f.dependents, '') + '</div>' : '') +
            (!f.dependencies.length && !f.dependents.length ? '<span style="color:var(--text-muted)">无</span>' : '') +
          '</td>' +
          '<td><div>' + esc(f.detail) + '</div>' + (f.acceptance ? '<div style="margin-top:5px;color:var(--text-secondary)"><strong>验收：</strong>' + esc(f.acceptance) + '</div>' : '') + '</td>' +
          '<td>' + (f.evidence.length ? f.evidence.map((ev) => '<div style="margin-bottom:3px"><a href="' + esc(safeHref(ev.path)) + '">' + esc(ev.label) + '</a></div>').join('') : '<span style="color:var(--text-muted)">无</span>') + '</td>' +
        '</tr>'
      ).join('') +
      '</tbody></table></div>';
  }

  function collectTransitive(startId, direction) {
    const visited = new Set();
    const queue = [startId];
    while (queue.length) {
      const cur = queue.shift();
      const node = featureById.get(cur);
      if (!node) continue;
      const nexts = direction === 'up' ? node.dependencies : node.dependents;
      for (const nx of nexts) {
        if (!visited.has(nx) && nx !== startId) {
          visited.add(nx);
          queue.push(nx);
        }
      }
    }
    return Array.from(visited);
  }

  function buildFocusSvg(center) {
    const ups = center.dependencies.map((id) => featureById.get(id)).filter(Boolean);
    const downs = center.dependents.map((id) => featureById.get(id)).filter(Boolean);
    const maxRows = Math.max(ups.length, downs.length, 1);
    const H = Math.max(290, maxRows * 68 + 80);
    const W = 780;
    const cx = 390, cy = Math.round(H / 2);
    const lx = 120, rx = 660;

    let edgesSvg = '';
    let nodesSvg = '';

    ups.forEach((u, idx) => {
      const ny = Math.round(((idx + 1) / (ups.length + 1)) * (H - 40) + 20);
      const midX = Math.round((lx + 96 + cx - 104) / 2);
      edgesSvg += '<path d="M ' + (lx + 96) + ' ' + ny + ' C ' + midX + ' ' + ny + ', ' + midX + ' ' + cy + ', ' + (cx - 104) + ' ' + cy + '" fill="none" stroke="var(--accent)" stroke-width="2" marker-end="url(#arrowHead)"/>';
      nodesSvg += '<g data-graph-focus="' + esc(u.id) + '" style="cursor:pointer">' +
        '<rect x="' + (lx - 96) + '" y="' + (ny - 22) + '" width="192" height="44" rx="9" fill="var(--surface-subtle)" stroke="var(--accent-border)" stroke-width="1.5"/>' +
        '<text x="' + lx + '" y="' + (ny - 3) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent)">' + esc(u.id) + '</text>' +
        '<text x="' + lx + '" y="' + (ny + 13) + '" text-anchor="middle" font-size="11" fill="var(--text)">' + esc(u.title.slice(0, 14)) + '</text>' +
      '</g>';
    });

    downs.forEach((d, idx) => {
      const ny = Math.round(((idx + 1) / (downs.length + 1)) * (H - 40) + 20);
      const midX = Math.round((cx + 104 + rx - 96) / 2);
      edgesSvg += '<path d="M ' + (cx + 104) + ' ' + cy + ' C ' + midX + ' ' + cy + ', ' + midX + ' ' + ny + ', ' + (rx - 96) + ' ' + ny + '" fill="none" stroke="#16a34a" stroke-width="2" marker-end="url(#arrowHeadGreen)"/>';
      nodesSvg += '<g data-graph-focus="' + esc(d.id) + '" style="cursor:pointer">' +
        '<rect x="' + (rx - 96) + '" y="' + (ny - 22) + '" width="192" height="44" rx="9" fill="var(--surface-subtle)" stroke="#86efac" stroke-width="1.5"/>' +
        '<text x="' + rx + '" y="' + (ny - 3) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="#15803d">' + esc(d.id) + '</text>' +
        '<text x="' + rx + '" y="' + (ny + 13) + '" text-anchor="middle" font-size="11" fill="var(--text)">' + esc(d.title.slice(0, 14)) + '</text>' +
      '</g>';
    });

    return '<div class="graph-stage"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="节点依赖关系图">' +
      '<defs>' +
        '<marker id="arrowHead" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="var(--accent)"/></marker>' +
        '<marker id="arrowHeadGreen" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#16a34a"/></marker>' +
      '</defs>' +
      '<text x="' + lx + '" y="22" text-anchor="middle" font-size="11" fill="var(--text-muted)">前置依赖 (' + ups.length + ')</text>' +
      '<text x="' + cx + '" y="22" text-anchor="middle" font-size="11" fill="var(--text-muted)">当前聚焦节点</text>' +
      '<text x="' + rx + '" y="22" text-anchor="middle" font-size="11" fill="var(--text-muted)">下游影响 (' + downs.length + ')</text>' +
      edgesSvg + nodesSvg +
      '<g>' +
        '<rect x="' + (cx - 104) + '" y="' + (cy - 28) + '" width="208" height="56" rx="11" fill="var(--accent)" stroke="var(--accent-border)" stroke-width="2"/>' +
        '<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#ffffff">' + esc(center.id) + '</text>' +
        '<text x="' + cx + '" y="' + (cy + 15) + '" text-anchor="middle" font-size="11.5" fill="#e0e7ff">' + esc(center.title.slice(0, 16)) + '</text>' +
      '</g>' +
    '</svg></div>';
  }

  function buildFullChainSvg(selectedId) {
    const linkedIds = new Set();
    model.graph.edges.forEach((ed) => { linkedIds.add(ed.from); linkedIds.add(ed.to); });
    const nodes = allFeatures.filter((f) => linkedIds.has(f.id));
    if (!nodes.length) {
      return '<div class="empty-state"><strong>当前 PRD 尚未声明显式依赖边</strong>在源 JSON 的节点 <code>dependencies</code> 字段中声明前置节点 ID 后，即可在此查看依赖拓扑图。</div>';
    }
    // Simple longest-path layering
    const depth = new Map();
    function getDepth(id, seen) {
      if (depth.has(id)) return depth.get(id);
      if (seen.has(id)) return 0;
      seen.add(id);
      const node = featureById.get(id);
      if (!node || !node.dependencies.length) { depth.set(id, 0); return 0; }
      const d = 1 + Math.max(...node.dependencies.map((dep) => getDepth(dep, new Set(seen))));
      depth.set(id, d);
      return d;
    }
    nodes.forEach((n) => getDepth(n.id, new Set()));
    const layers = new Map();
    nodes.forEach((n) => {
      const lv = depth.get(n.id) || 0;
      if (!layers.has(lv)) layers.set(lv, []);
      layers.get(lv).push(n);
    });
    const maxLayer = Math.max(...layers.keys());
    const maxColSize = Math.max(...Array.from(layers.values()).map((arr) => arr.length));
    const colW = 210, rowH = 74;
    const W = Math.max(760, (maxLayer + 1) * colW + 40);
    const H = Math.max(260, maxColSize * rowH + 60);
    const pos = new Map();

    for (let lv = 0; lv <= maxLayer; lv++) {
      const col = layers.get(lv) || [];
      col.forEach((n, idx) => {
        const x = 115 + lv * colW;
        const y = Math.round(((idx + 1) / (col.length + 1)) * (H - 30) + 15);
        pos.set(n.id, { x, y });
      });
    }

    let edgesSvg = '';
    model.graph.edges.forEach((ed) => {
      const p1 = pos.get(ed.from);
      const p2 = pos.get(ed.to);
      if (!p1 || !p2) return;
      const mx = Math.round((p1.x + 84 + p2.x - 84) / 2);
      edgesSvg += '<path d="M ' + (p1.x + 84) + ' ' + p1.y + ' C ' + mx + ' ' + p1.y + ', ' + mx + ' ' + p2.y + ', ' + (p2.x - 84) + ' ' + p2.y + '" fill="none" stroke="var(--accent)" stroke-width="1.8" marker-end="url(#chainArrow)"/>';
    });

    let nodesSvg = '';
    nodes.forEach((n) => {
      const p = pos.get(n.id);
      const isSel = n.id === selectedId;
      nodesSvg += '<g data-graph-focus="' + esc(n.id) + '" style="cursor:pointer">' +
        '<rect x="' + (p.x - 84) + '" y="' + (p.y - 22) + '" width="168" height="44" rx="9" fill="' + (isSel ? 'var(--accent)' : 'var(--surface-subtle)') + '" stroke="var(--accent-border)" stroke-width="' + (isSel ? '2' : '1.5') + '"/>' +
        '<text x="' + p.x + '" y="' + (p.y - 3) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="' + (isSel ? '#ffffff' : 'var(--accent)') + '">' + esc(n.id) + '</text>' +
        '<text x="' + p.x + '" y="' + (p.y + 13) + '" text-anchor="middle" font-size="10.5" fill="' + (isSel ? '#e0e7ff' : 'var(--text)') + '">' + esc(n.title.slice(0, 12)) + '</text>' +
      '</g>';
    });

    return '<div class="graph-stage"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="全部依赖链路拓扑图">' +
      '<defs><marker id="chainArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="var(--accent)"/></marker></defs>' +
      edgesSvg + nodesSvg +
    '</svg></div>';
  }

  function renderGraphView(state) {
    let listItems = state.features;
    if (graphOnlyLinked) {
      listItems = listItems.filter((f) => f.dependencies.length > 0 || f.dependents.length > 0);
    }
    if (!featureById.has(selectedGraphId)) {
      selectedGraphId = listItems[0] ? listItems[0].id : (allFeatures[0] ? allFeatures[0].id : '');
    }
    const center = featureById.get(selectedGraphId);
    const linkedNodes = allFeatures.filter((f) => f.dependencies.length > 0 || f.dependents.length > 0);
    const transUp = center ? collectTransitive(center.id, 'up') : [];
    const transDown = center ? collectTransitive(center.id, 'down') : [];

    viewGraph.innerHTML =
      '<div class="graph-wrap">' +
        '<div class="graph-bar">' +
          '<span>关系网仅基于源 JSON 显式 <code>dependencies</code> 字段生成：共 <strong>' + allFeatures.length + '</strong> 节点 · <strong>' + model.summary.dependencyEdges + '</strong> 条依赖边 · <strong>' + linkedNodes.length + '</strong> 个节点参与依赖链路</span>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="toggle-btn' + (graphOnlyLinked ? ' active' : '') + '" id="graphLinkedToggle">' + (graphOnlyLinked ? '显示全部节点' : '仅看有依赖节点 (' + linkedNodes.length + ')') + '</button>' +
            '<button type="button" class="toggle-btn' + (graphMode === 'focus' ? ' active' : '') + '" data-graph-mode="focus">聚焦图</button>' +
            '<button type="button" class="toggle-btn' + (graphMode === 'all' ? ' active' : '') + '" data-graph-mode="all">全链路拓扑</button>' +
          '</div>' +
        '</div>' +
        '<div class="graph-layout">' +
          '<aside class="graph-card">' +
            '<div style="font-size:12px;color:var(--text-muted)">节点列表 (' + listItems.length + ')</div>' +
            '<div class="graph-list">' +
              (listItems.map((f) =>
                '<button type="button" class="graph-item' + (f.id === selectedGraphId ? ' active' : '') + '" data-graph-focus="' + esc(f.id) + '">' +
                  '<div class="graph-item-top"><span class="mono" style="font-weight:700;color:var(--accent)">' + esc(f.id) + '</span><span class="badge ' + statusTone(f.status) + '">' + esc(f.status) + '</span></div>' +
                  '<div style="font-weight:600;font-size:13px;color:var(--text)">' + esc(f.title) + '</div>' +
                  '<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">' + esc(f.moduleId + ' · 前置 ' + f.dependencies.length + ' · 下游 ' + f.dependents.length) + '</div>' +
                '</button>'
              ).join('') || '<div class="empty-state">无匹配节点</div>') +
            '</div>' +
          '</aside>' +
          '<div class="graph-card">' +
            (center ? (
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
                '<span class="mono" style="font-weight:700;font-size:14px;color:var(--accent)">' + esc(center.id) + '</span>' +
                '<strong style="font-size:17px">' + esc(center.title) + '</strong>' +
                '<span class="badge ' + statusTone(center.status) + '">' + esc(center.status) + '</span>' +
                '<button type="button" class="mini-btn" style="margin-left:auto" data-open-drawer="' + esc(center.id) + '">打开详情抽屉</button>' +
                '<button type="button" class="mini-btn" data-jump-prd="' + esc(center.id) + '">定位 PRD 详单 ↗</button>' +
              '</div>' +
              '<p style="margin:0 0 8px;font-size:13px;color:var(--text-secondary)">' + esc(center.detail) + '</p>' +
              (graphMode === 'all' ? buildFullChainSvg(center.id) : buildFocusSvg(center)) +
              (!center.dependencies.length && !center.dependents.length
                ? '<div class="shot-empty" style="margin-bottom:10px">该节点暂无显式前置依赖或下游依赖。' +
                  (linkedNodes.length ? ' 可快速查看已建链路节点：' + linkedNodes.slice(0, 6).map((n) => '<button type="button" class="mini-btn" style="margin:2px 4px" data-graph-focus="' + esc(n.id) + '">' + esc(n.id) + '</button>').join('') : '') +
                '</div>'
                : '') +
              '<div class="graph-cols">' +
                '<div class="subcard"><h4>直接前置依赖 (' + center.dependencies.length + ') · 全部上游 (' + transUp.length + ')</h4>' + renderDepChips(center.dependencies, '无直接前置依赖') +
                  (transUp.length > center.dependencies.length ? '<div style="margin-top:8px;font-size:12px;color:var(--text-muted)">全链路溯源：' + transUp.map((id) => '<button type="button" class="mini-btn" style="margin:2px" data-graph-focus="' + esc(id) + '">' + esc(id) + '</button>').join('') + '</div>' : '') +
                '</div>' +
                '<div class="subcard"><h4>直接下游影响 (' + center.dependents.length + ') · 全部下游 (' + transDown.length + ')</h4>' + renderDepChips(center.dependents, '暂无下游依赖') +
                  (transDown.length > center.dependents.length ? '<div style="margin-top:8px;font-size:12px;color:var(--text-muted)">全链路波及：' + transDown.map((id) => '<button type="button" class="mini-btn" style="margin:2px" data-graph-focus="' + esc(id) + '">' + esc(id) + '</button>').join('') + '</div>' : '') +
                '</div>' +
              '</div>'
            ) : '<div class="empty-state">请选择左侧节点</div>') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function render() {
    const state = getFilteredData();
    countEl.textContent = '当前显示 ' + state.features.length + ' / ' + allFeatures.length + ' 个节点（' + state.modules.length + ' / ' + model.modules.length + ' 模块）';
    renderMapView(state);
    renderPrdView(state);
    renderTableView(state);
    renderGraphView(state);
  }

  function setView(view) {
    currentView = view;
    viewMap.classList.toggle('hidden', view !== 'map');
    viewPrd.classList.toggle('hidden', view !== 'prd');
    viewTable.classList.toggle('hidden', view !== 'table');
    viewGraph.classList.toggle('hidden', view !== 'graph');
    mapActions.classList.toggle('hidden', view !== 'map');
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function openDrawer(id, pushHistory = true) {
    const f = featureById.get(id);
    if (!f) return;
    if (pushHistory && activeDrawerId && activeDrawerId !== id) {
      drawerHistory.push(activeDrawerId);
    }
    activeDrawerId = id;
    drawerTitle.textContent = f.id + ' · ' + f.title;
    drawerNav.innerHTML =
      (drawerHistory.length ? '<button type="button" class="mini-btn" id="drawerBackBtn">← 返回 ' + esc(drawerHistory[drawerHistory.length - 1]) + '</button>' : '') +
      '<span class="badge">' + esc(f.moduleId + ' · ' + f.moduleTitle) + '</span>' +
      '<span class="badge ' + statusTone(f.status) + '">' + esc(f.status) + '</span>' +
      '<span class="badge">入板：' + esc(f.boardStatus) + '</span>' +
      (f.priority !== '未标注' ? '<span class="badge accent">' + esc(f.priority) + '</span>' : '');

    drawerBody.innerHTML =
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" class="mini-btn" data-jump-graph="' + esc(f.id) + '">在关系网中查看 ↗</button>' +
        '<button type="button" class="mini-btn" data-jump-prd="' + esc(f.id) + '">定位 PRD 详单 ↗</button>' +
      '</div>' +
      editUi.form(f) +
      '<div class="drawer-sec"><h3>验收标准</h3><p>' + esc(f.acceptance || '待进一步细化，不代表已验收。') + '</p></div>' +
      '<div class="drawer-sec"><h3>风险与边界</h3><p>' + esc(f.risks || '暂无单独记录风险/边界。') + '</p></div>' +
      '<div class="drawer-sec"><h3>前置依赖 (' + f.dependencies.length + ') · 点击一键跳转</h3>' + renderDepChips(f.dependencies, '无明确前置依赖') + '</div>' +
      '<div class="drawer-sec"><h3>下游影响 (' + f.dependents.length + ') · 点击一键跳转</h3>' + renderDepChips(f.dependents, '暂无下游依赖') + '</div>' +
      '<div class="drawer-sec"><h3>依据与证据 (' + f.evidence.length + ')</h3>' +
        (f.evidence.length
          ? '<ul class="ev-list">' + f.evidence.map((ev) => '<li><a href="' + esc(safeHref(ev.path)) + '">' + esc(ev.label) + '</a></li>').join('') + '</ul>'
          : '<p style="color:var(--text-muted)">暂无证据链接</p>') +
      '</div>' +
      '<div class="drawer-sec"><h3>实测截图画廊 (' + f.screenshots.length + ')</h3>' + renderShotGallery(f, true) + '</div>';

    editUi.bindForm(f, () => openDrawer(id, false), closeDrawer);
    drawer.hidden = false;
    drawerBackdrop.hidden = false;
    document.getElementById('drawerClose').focus();
  }

  function closeDrawer() {
    drawer.hidden = true;
    drawerBackdrop.hidden = true;
    activeDrawerId = '';
    drawerHistory = [];
  }

  let lightboxOpener = null;
  function openLightbox(btn) {
    lightboxOpener = btn;
    document.getElementById('lbTitle').textContent = btn.dataset.lbTitle || '实测截图';
    document.getElementById('lbMeta').textContent = [btn.dataset.lbMeta, btn.dataset.lbPath].filter(Boolean).join(' · ');
    const sumEl = document.getElementById('lbSummary');
    sumEl.textContent = btn.dataset.lbSummary ? ('视觉摘要：' + btn.dataset.lbSummary) : '';
    sumEl.style.display = btn.dataset.lbSummary ? 'block' : 'none';
    const img = document.getElementById('lbImg');
    img.src = safeHref(btn.dataset.lbSrc);
    img.alt = btn.dataset.lbTitle || '实测截图';
    lightbox.classList.add('open');
    document.getElementById('lbClose').focus();
  }

  function closeLightbox() {
    lightbox.classList.remove('open');
    if (lightboxOpener && lightboxOpener.isConnected) lightboxOpener.focus();
  }

  function toggleCardInline(cardEl) {
    const extra = cardEl.querySelector('.card-extra');
    if (!extra) return;
    const willOpen = extra.classList.contains('hidden');
    extra.classList.toggle('hidden', !willOpen);
    cardEl.setAttribute('aria-expanded', String(willOpen));
    const btn = cardEl.querySelector('[data-toggle-card]');
    if (btn) btn.textContent = willOpen ? '收起预览' : '展开预览';
  }

  function jumpToNode(id) {
    if (!featureById.has(id)) return;
    if (!drawer.hidden) {
      openDrawer(id, true);
      return;
    }
    if (currentView === 'graph') {
      selectedGraphId = id;
      render();
      return;
    }
    if (currentView === 'prd') {
      const target = document.getElementById('prd-' + id);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('highlighted');
        setTimeout(() => target.classList.remove('highlighted'), 1600);
        return;
      }
    }
    openDrawer(id, true);
  }

  // Event bindings
  qInput.addEventListener('input', render);
  modFilter.addEventListener('change', render);
  statusFilter.addEventListener('change', render);
  tierFilter.addEventListener('change', render);

  resetBtn.addEventListener('click', () => {
    qInput.value = '';
    modFilter.value = '';
    statusFilter.value = '';
    tierFilter.value = '';
    render();
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  document.getElementById('expandCardsBtn').addEventListener('click', function () {
    expandAllCards = !expandAllCards;
    this.textContent = expandAllCards ? '收起全部卡片' : '展开全部卡片';
    this.classList.toggle('active', expandAllCards);
    render();
  });

  document.getElementById('openModsBtn').addEventListener('click', () => {
    viewMap.querySelectorAll('details.branch').forEach((d) => { d.open = true; });
  });
  document.getElementById('closeModsBtn').addEventListener('click', () => {
    viewMap.querySelectorAll('details.branch').forEach((d) => { d.open = false; });
  });

  document.getElementById('themeBtn').addEventListener('click', function () {
    const html = document.documentElement;
    const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
    html.dataset.theme = next;
    this.textContent = next === 'dark' ? '切换亮色' : '切换暗色';
  });

  document.getElementById('exportBtn').addEventListener('click', () => {
    editUi.download(JSON.stringify(model, null, 2), appMeta.downloadFileName);
  });

  const editUi = (${mountEditor.toString()})(editor, validateAndNormalize, DEFAULT_STATUSES, storageKey, (updated) => {
    model = updated;
    allFeatures = model.modules.flatMap((m) => m.features);
    featureById = new Map(allFeatures.map((f) => [f.id, f]));
    document.querySelector('header h1').textContent = model.title;
    document.title = model.title;
    const filters = [modFilter, statusFilter, tierFilter];
    const values = filters.map((filter) => filter.value);
    initStatsAndFilters();
    filters.forEach((filter, index) => {
      if (Array.from(filter.options).some((option) => option.value === values[index])) filter.value = values[index];
    });
    editUi.refreshControls();
    render();
  }, esc, appMeta.stem);

  document.getElementById('densityBtn').onclick = (event) => {
    const detailed = viewMap.classList.toggle('detailed');
    event.currentTarget.setAttribute('aria-pressed', String(detailed));
    event.currentTarget.textContent = detailed ? '精简卡片' : '详尽卡片';
  };
  viewMap.addEventListener('toggle', (event) => {
    const branch = event.target;
    if (!branch.isConnected || !branch.matches('details[data-module]')) return;
    if (branch.open) collapsedModules.delete(branch.dataset.module);
    else collapsedModules.add(branch.dataset.module);
  }, true);

  function rename(feature) {
    editUi.title('编辑节点标题', feature.title, (value) => {
      editor.patch(feature.id, { title: value });
      return feature.id;
    });
  }

  function renameHeading(id, currentTitle, label) {
    editUi.title(label, currentTitle, (value) => editor.patch(id, { title: value }));
  }

  viewMap.addEventListener('dblclick', (event) => {
    if (event.target.closest('[data-root-title]')) {
      renameHeading('', model.title, '编辑根标题');
      return;
    }
    if (!event.target.closest('.leaf-title')) return;
    const card = event.target.closest('.leaf');
    if (card) rename(featureById.get(card.dataset.featureId));
  });

  document.getElementById('drawerClose').addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);
  document.getElementById('lbClose').addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', (ev) => { if (ev.target === lightbox) closeLightbox(); });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !ev.target.closest('dialog')) {
      if (lightbox.classList.contains('open')) {
        closeLightbox();
      } else if (!drawer.hidden) {
        closeDrawer();
      }
    }
  });

  viewMap.addEventListener('keydown', (ev) => {
    if (!ev.target.matches('.leaf')) return;
    const feature = featureById.get(ev.target.dataset.featureId);
    if (ev.key === 'Enter' || (ev.key === 'Tab' && !ev.shiftKey)) {
      ev.preventDefault();
      editUi.add(feature, ev.key === 'Tab');
    } else if (ev.key === ' ') {
      ev.preventDefault();
      toggleCardInline(ev.target);
    }
  });

  // Unified click delegation
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-rename-root]')) {
      renameHeading('', model.title, '编辑根标题');
      return;
    }
    const renameModule = ev.target.closest('[data-rename-module]');
    if (renameModule) {
      ev.preventDefault();
      const id = renameModule.closest('[data-module]').dataset.module;
      const module = model.modules.find((entry) => entry.id === id);
      renameHeading(id, module.title, '编辑模块标题');
      return;
    }
    const cardAction = ev.target.closest('[data-rename], [data-add-child], [data-add-sibling], [data-collapse-node]');
    if (cardAction) {
      const feature = featureById.get(cardAction.closest('.leaf').dataset.featureId);
      if (cardAction.hasAttribute('data-rename')) rename(feature);
      else if (cardAction.hasAttribute('data-collapse-node')) {
        if (collapsedNodes.has(feature.id)) collapsedNodes.delete(feature.id);
        else collapsedNodes.add(feature.id);
        render();
        viewMap.querySelector('[data-feature-id="' + CSS.escape(feature.id) + '"] [data-collapse-node]')?.focus();
      } else editUi.add(feature, cardAction.hasAttribute('data-add-child'));
      return;
    }
    const backBtn = ev.target.closest('#drawerBackBtn');
    if (backBtn) {
      const prev = drawerHistory.pop();
      if (prev) openDrawer(prev, false);
      return;
    }

    const shotBtn = ev.target.closest('.shot-thumb');
    if (shotBtn) {
      ev.stopPropagation();
      openLightbox(shotBtn);
      return;
    }

    const jumpGraph = ev.target.closest('[data-jump-graph]');
    if (jumpGraph) {
      ev.stopPropagation();
      closeDrawer();
      selectedGraphId = jumpGraph.dataset.jumpGraph;
      setView('graph');
      render();
      return;
    }

    const jumpPrd = ev.target.closest('[data-jump-prd]');
    if (jumpPrd) {
      ev.stopPropagation();
      const targetId = jumpPrd.dataset.jumpPrd;
      closeDrawer();
      setView('prd');
      const el = document.getElementById('prd-' + targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('highlighted');
        setTimeout(() => el.classList.remove('highlighted'), 1600);
      }
      return;
    }

    const jumpNode = ev.target.closest('[data-jump-node]');
    if (jumpNode) {
      ev.stopPropagation();
      jumpToNode(jumpNode.dataset.jumpNode);
      return;
    }

    const toggleBtn = ev.target.closest('[data-toggle-card]');
    if (toggleBtn) {
      ev.stopPropagation();
      const card = toggleBtn.closest('.leaf');
      if (card) toggleCardInline(card);
      return;
    }

    const openDrawerBtn = ev.target.closest('[data-open-drawer]');
    if (openDrawerBtn) {
      ev.stopPropagation();
      openDrawer(openDrawerBtn.dataset.openDrawer, true);
      return;
    }

    const graphFocus = ev.target.closest('[data-graph-focus]');
    if (graphFocus) {
      selectedGraphId = graphFocus.dataset.graphFocus;
      render();
      return;
    }

    const graphModeBtn = ev.target.closest('[data-graph-mode]');
    if (graphModeBtn) {
      graphMode = graphModeBtn.dataset.graphMode;
      render();
      return;
    }

    if (ev.target.closest('#graphLinkedToggle')) {
      graphOnlyLinked = !graphOnlyLinked;
      render();
      return;
    }

    // Clicking card body (outside expanded extra box/links) opens detail drawer
    const card = ev.target.closest('.leaf');
    if (card && !ev.target.closest('.card-extra, .leaf-title, a, button')) {
      openDrawer(card.dataset.featureId, true);
    }
  });

  editUi.redraw();
  document.getElementById('editFeedback').textContent = storageWarning ||
    (editor.restored ? '已恢复浏览器中的编辑' : saved ? '无法恢复之前的编辑记录。' : '');
})();
</script>
</body>
</html>
`;
}

module.exports = {
  escapeHtml,
  safeJsonForScript,
  renderResolvedJson,
  renderMermaid,
  renderMarkdown,
  renderHtml,
};
