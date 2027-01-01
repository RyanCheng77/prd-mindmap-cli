'use strict';

// The same state operations run in Node tests and inside the generated page.
function createEditor(baseline, validate, saved) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const idOf = (item) => typeof item?.id === 'string' ? item.id.trim() : '';
  const index = (source) => new Map(source.modules.flatMap((module) => [
    [idOf(module), { item: module }],
    ...module.features.map((item) => [idOf(item), { item, module }]),
  ]));
  const protectedIds = index(baseline);
  const initial = { source: clone(baseline), conflicts: [] };
  const deleted = (source) => Array.isArray(source.deletedIds) ? source.deletedIds : [];
  const isDeleted = (source, id) => deleted(source).some((value) => typeof value === 'string' && value.trim() === id);
  const snapshots = saved?.snapshots;
  function validSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.conflicts) || !validate(snapshot.source).ok) return false;
    const records = index(snapshot.source);
    return [...protectedIds].every(([id, entry]) => {
      const current = records.get(id);
      return current && idOf(current.module) === idOf(entry.module);
    }) && ![...records.keys()].some((id) => isDeleted(snapshot.source, id));
  }
  const restored = Array.isArray(snapshots) && Number.isInteger(saved.cursor)
    && saved.cursor >= 0 && saved.cursor < snapshots.length && snapshots.every(validSnapshot);
  let history = restored ? snapshots : [initial];
  let cursor = restored ? saved.cursor : 0;
  const current = () => history[cursor];

  function commit(next) {
    const result = validate(next.source);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    history = [...history.slice(0, cursor + 1), next].slice(-41);
    cursor = history.length - 1;
  }

  function patch(id, fields) {
    const next = clone(current());
    const item = id ? index(next.source).get(id)?.item : next.source;
    if (!item) throw new Error('找不到要编辑的节点。');
    const editable = id ? ['title', 'detail', 'notes', 'source', 'status'] : ['title'];
    for (const key of editable) {
      if (Object.hasOwn(fields, key)) item[key] = fields[key];
    }
    if (JSON.stringify(next) !== JSON.stringify(current())) commit(next);
  }

  function add(anchor, item, child) {
    const next = clone(current());
    const records = index(next.source);
    const entry = records.get(anchor);
    const id = idOf(item);
    if (!id || records.has(id) || isDeleted(next.source, id)) throw new Error('编号不可用。');
    if (!entry?.module) throw new Error('请选择一个需求节点。');
    const parent = child ? anchor : entry.item.mindmapParentId;
    entry.module.features.push({ ...clone(item), ...(parent && { mindmapParentId: parent }) });
    commit(next);
  }

  function remove(id) {
    if (!id || protectedIds.has(id)) throw new Error('根节点和构建时已发出的编号受保护。');
    const next = clone(current());
    const entry = index(next.source).get(id);
    if (!entry?.module) throw new Error('找不到要删除的节点。');
    entry.module.features = entry.module.features.filter((item) => idOf(item) !== id);
    next.source.deletedIds = [...deleted(next.source), id];
    commit(next);
  }

  function equal(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }

  function preview(candidate) {
    if (!Array.isArray(candidate?.modules)) throw new Error('候选 JSON 需要 modules 数组。');
    const before = current();
    const next = clone(before);
    const records = index(next.source);
    const seen = new Set();
    const added = [];
    const skipped = [];
    const conflicts = [];

    function register(item) {
      const id = idOf(item);
      if (!id || seen.has(id)) throw new Error('候选中的编号为空或重复。');
      seen.add(id);
      return id;
    }

    function compare(id, existing, incoming, excluded) {
      const changes = Object.keys(incoming).filter((key) => !excluded.includes(key) && !equal(incoming[key], existing[key]));
      if (!changes.length) return;
      const conflict = {
        id,
        changes: changes.sort().map((key) => ({
          key,
          current: Object.hasOwn(existing, key) ? existing[key] : null,
          incoming: incoming[key],
        })),
      };
      conflicts.push(conflict);
      const match = next.conflicts.findIndex((entry) => entry.id === id && equal(entry, conflict));
      if (match === -1) next.conflicts.push(conflict);
    }

    for (const incoming of candidate.modules) {
      const moduleId = register(incoming);
      if (!Array.isArray(incoming.features)) throw new Error('候选模块需要 features 数组。');
      const target = records.get(moduleId);
      if (target?.module) throw new Error('模块编号与已有节点冲突：' + moduleId);
      let module;
      if (isDeleted(next.source, moduleId)) {
        skipped.push(moduleId);
      } else if (target) {
        module = target.item;
        compare(moduleId, module, incoming, ['id', 'features']);
      } else {
        module = { ...clone(incoming), features: [] };
      }
      for (const item of incoming.features) {
        const id = register(item);
        if (!module || isDeleted(next.source, id)) {
          skipped.push(id);
          continue;
        }
        const existing = records.get(id);
        if (existing) {
          if (!existing.module) throw new Error('节点编号与已有模块冲突：' + id);
          compare(id, { ...existing.item, moduleId: idOf(existing.module) }, { ...item, moduleId }, ['id']);
          continue;
        }
        module.features.push(clone(item));
        added.push(id);
      }
      if (!target && module?.features.length) {
        next.source.modules.push(module);
        added.unshift(moduleId);
      }
    }

    const errors = validate(next.source).errors;
    return {
      added, skipped, conflicts, errors,
      changed: !equal(before, next),
      apply() {
        if (current() !== before) throw new Error('文档已改变，请重新预览。');
        if (!equal(before, next)) commit(next);
      },
    };
  }

  return {
    current, patch, add, remove, preview,
    restored,
    statuses: (defaults) => {
      const statuses = current().source.statuses;
      return Array.isArray(statuses) && statuses.length
        ? [...new Set(statuses.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))]
        : defaults;
    },
    canUndo: () => cursor > 0,
    canRedo: () => cursor < history.length - 1,
    undo() { if (cursor > 0) cursor--; },
    redo() { if (cursor < history.length - 1) cursor++; },
    reset() { history = [initial]; cursor = 0; },
    serialize: () => ({ snapshots: history, cursor }),
    exportSource: () => JSON.stringify(current().source, null, 2) + '\n',
  };
}

module.exports = { createEditor };
