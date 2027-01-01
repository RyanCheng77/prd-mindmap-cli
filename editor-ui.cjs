'use strict';

function mountEditor(editor, normalize, defaults, key, update, escape, stem) {
  const byId = (id) => document.getElementById(id);
  const feedback = byId('editFeedback');
  const undo = byId('undoEdit');
  const redo = byId('redoEdit');
  const titleDialog = byId('titleDialog');
  const mergeDialog = byId('mergeDialog');
  const mergeText = byId('mergeText');
  const mergePreview = byId('mergePreview');
  const apply = byId('applyMerge');
  let titleAction;
  let pending;
  let readingFile = 0;

  function redraw() {
    undo.disabled = !editor.canUndo();
    redo.disabled = !editor.canRedo();
    update(normalize(editor.current().source).model);
  }

  function change(action, message = '') {
    try {
      action();
    } catch (error) {
      feedback.textContent = error.message;
      return false;
    }
    redraw();
    try {
      localStorage.setItem(key, JSON.stringify(editor.serialize()));
      feedback.textContent = message || '已保存到此浏览器';
    } catch {
      feedback.textContent = '浏览器无法保存。请导出源 JSON，以免刷新后丢失。';
    }
    return true;
  }

  function title(label, value, action) {
    byId('titleDialogHeading').textContent = label;
    const input = byId('nodeTitleInput');
    input.value = value;
    byId('titleError').textContent = '';
    titleAction = action;
    titleOpener = document.activeElement;
    titleDialog.showModal();
    input.select();
  }

  function add(feature, child) {
    title(child ? '新增子节点' : '新增同级节点', '', (value) => {
      const source = editor.current().source;
      const ids = new Set([
        ...(Array.isArray(source.deletedIds) ? source.deletedIds.filter((id) => typeof id === 'string') : []),
        ...source.modules.flatMap((module) => [module.id, ...module.features.map((node) => node.id)]),
      ].map((id) => id.trim()));
      let id;
      do {
        const value = crypto.getRandomValues(new Uint32Array(1))[0];
        id = 'n.' + value.toString(16).padStart(8, '0');
      } while (ids.has(id));
      const status = editor.statuses(defaults)[0];
      editor.add(feature.id, {
        id,
        title: value,
        detail: value,
        ...(status && { status }),
      }, child);
      return id;
    });
  }

  let focusAfterAdd;
  byId('titleForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = byId('nodeTitleInput');
    const value = input.value.trim();
    if (!value) {
      byId('titleError').textContent = '请输入标题。';
      return;
    }
    if (change(() => { focusAfterAdd = titleAction(value); })) {
      titleDialog.close();
      if (typeof focusAfterAdd === 'string') {
        document.querySelector('[data-feature-id="' + CSS.escape(focusAfterAdd) + '"]')?.focus();
      }
    } else {
      byId('titleError').textContent = feedback.textContent;
    }
  });
  let titleOpener;
  titleDialog.addEventListener('close', () => {
    if (titleOpener?.matches('.leaf') && document.activeElement === titleOpener) {
      titleOpener.querySelector('[data-rename]')?.focus();
    }
  });
  byId('cancelTitle').onclick = () => titleDialog.close();

  function download(json, filename) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showValue(value) {
    return value === null ? '（空）' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  }

  function conflictsHtml(conflicts) {
    return conflicts.map(({ id, changes }) =>
      '<section class="drawer-sec"><h3>待讨论 · ' + escape(id) + '</h3>' +
        changes.map(({ key, current, incoming }) =>
          '<p><strong>' + escape(key) + '</strong></p><div class="compare">' +
          '<div><strong>当前</strong><pre>' + escape(showValue(current)) + '</pre></div>' +
          '<div><strong>候选</strong><pre>' + escape(showValue(incoming)) + '</pre></div></div>'
        ).join('') + '</section>'
    ).join('');
  }

  function invalidatePreview() {
    pending = undefined;
    apply.disabled = true;
    mergePreview.textContent = '';
  }

  byId('mergeOpen').onclick = () => {
    invalidatePreview();
    mergeDialog.showModal();
  };
  byId('mergeClose').onclick = () => mergeDialog.close();
  mergeText.oninput = () => {
    readingFile++;
    invalidatePreview();
  };
  byId('mergeFile').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    const request = ++readingFile;
    invalidatePreview();
    try {
      const text = await file.text();
      if (request === readingFile) mergeText.value = text;
    } catch {
      if (request === readingFile) mergePreview.textContent = '读取文件失败，请重试。';
    }
  };
  byId('previewMerge').onclick = () => {
    invalidatePreview();
    try {
      const result = editor.preview(JSON.parse(mergeText.value));
      const counts = '+' + result.added.length + ' 个新编号 · ' + result.skipped.length + ' 个墓碑跳过 · ' + result.conflicts.length + ' 处待讨论';
      const listing = (label, items) => items.length ? '<p>' + label + escape(items.join('、')) + '</p>' : '';
      mergePreview.innerHTML = '<p>' + counts + '</p>' + listing('新增：', result.added) +
        listing('跳过：', result.skipped) + listing('无法合并：', result.errors) +
        conflictsHtml(result.conflicts);
      pending = result;
      apply.disabled = result.errors.length > 0 || !result.changed;
    } catch (error) {
      mergePreview.textContent = '无法预览：' + error.message;
    }
  };
  apply.onclick = () => {
    if (pending && change(pending.apply, '已合并，可一次撤销')) mergeDialog.close();
  };

  byId('viewConflicts').onclick = () => {
    byId('conflictList').innerHTML = conflictsHtml(editor.current().conflicts);
    byId('conflictDialog').showModal();
  };
  byId('closeConflicts').onclick = () => byId('conflictDialog').close();

  undo.onclick = () => change(editor.undo);
  redo.onclick = () => change(editor.redo);
  byId('resetSource').onclick = () => {
    if (confirm('恢复构建时的内容？这会清除本页的编辑历史和待讨论记录。')) change(editor.reset, '已恢复构建版本');
  };
  byId('exportSource').onclick = () => download(editor.exportSource(), stem + '.json');

  return {
    redraw,
    title,
    add,
    change,
    download,
    refreshControls() {
      const count = editor.current().conflicts.length;
      byId('viewConflicts').hidden = count === 0;
      byId('viewConflicts').textContent = '待讨论 (' + count + ')';
    },
    form(feature) {
      const status = editor.statuses(defaults);
      return '<form id="featureEdit" class="drawer-sec edit-form">' +
        '<label>说明<textarea name="detail" required rows="3">' + escape(feature.detail) + '</textarea></label>' +
        '<label>备注<textarea name="notes" rows="2">' + escape(feature.notes) + '</textarea></label>' +
        '<label>来源<input name="source" value="' + escape(feature.source) + '"></label>' +
        '<label>状态<select name="status">' +
        (!feature.status ? '<option value="">未填写</option>' : '') +
        status.map((value) => '<option value="' + escape(value) + '"' +
          (feature.status === value ? ' selected' : '') + '>' + escape(value) + '</option>').join('') +
        '</select></label><div class="edit-actions"><button type="submit">保存详情</button>' +
        '<button type="button" id="deleteNode">删除节点</button></div><p id="featureEditError" role="status"></p></form>';
    },
    bindForm(feature, reopen, close) {
      const form = byId('featureEdit');
      form.onsubmit = (event) => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(form));
        if (!fields.status) delete fields.status;
        for (const key of ['detail', 'notes', 'source', 'status']) {
          if ((fields[key] ?? '') === (feature[key] ?? '')) delete fields[key];
        }
        if (change(() => editor.patch(feature.id, fields))) reopen();
        else byId('featureEditError').textContent = feedback.textContent;
      };
      byId('deleteNode').onclick = () => {
        if (change(() => editor.remove(feature.id))) close();
        else byId('featureEditError').textContent = feedback.textContent;
      };
    },
  };
}

module.exports = { mountEditor };
