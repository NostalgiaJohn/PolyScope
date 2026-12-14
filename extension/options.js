// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const find = (selector) => document.querySelector(selector);
const table = find('tbody'),
  selectAll = find('#select-all'),
  picked = find('#clear-picked'),
  clearAll = find('#clear-all'),
  search = find('#search'),
  dialog = find('dialog'),
  confirmButton = find('#confirm'),
  empty = find('#empty'),
  error = find('#error');
const selected = new Set();
let events = [],
  shown = [],
  pending = [],
  by = 'total',
  direction = -1,
  sequence = 0;

function size(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000;
    i++;
  }
  return bytes.toLocaleString(undefined, { maximumFractionDigits: i ? 2 : 0 }) + ' ' + units[i];
}
const count = (n, name) => n.toLocaleString() + ' ' + name + (n === 1 ? '' : 's');
const sum = (items, field) => items.reduce((total, item) => total + item[field], 0);
const date = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
function updateSelection() {
  const items = shown.filter((item) => selected.has(item.id));
  selectAll.checked = items.length > 0 && items.length === shown.length;
  selectAll.indeterminate = !!items.length && !selectAll.checked;
  selectAll.disabled = !shown.length;
  picked.hidden = !items.length;
  picked.textContent = 'Clear selected (' + items.length + ') · ' + size(sum(items, 'total')) + '…';
  for (const row of table.rows) {
    const input = row.querySelector('input');
    input.checked = selected.has(input.value);
    row.classList.toggle('selected', input.checked);
  }
}

function label(parent, tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function render() {
  const term = search.value.toLocaleLowerCase().trim();
  clearAll.hidden = !!term;
  shown = events.filter((e) => (e.title + ' ' + e.slug).toLocaleLowerCase().includes(term));
  shown.sort(
    (a, b) =>
      direction * (by === 'title' ? a.title.localeCompare(b.title) : a[by] - b[by]) ||
      a.title.localeCompare(b.title),
  );
  for (const button of document.querySelectorAll('[data-sort]')) {
    const th = button.closest('th');
    if (button.dataset.sort === by)
      th.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  }
  empty.hidden = shown.length > 0;
  empty.textContent = events.length ? 'No matching events.' : 'No cached events yet.';
  table.replaceChildren();
  for (const item of shown) {
    const row = table.insertRow();
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.value = item.id;
    check.setAttribute('aria-label', 'Select ' + item.title);
    check.onchange = () => {
      if (check.checked) selected.add(item.id);
      else selected.delete(item.id);
      updateSelection();
    };
    row.insertCell().append(check);
    const name = row.insertCell();
    label(name, 'span', item.title, 'title');
    label(name, 'small', count(item.markets, 'market'));
    const time = item.updated ? new Date(item.updated * 1000) : null;
    const checked = time ? date.format(time) : '—';
    const details = label(name, 'div', '', 'mobile');
    label(details, 'span', 'Chart ' + size(item.chart));
    label(details, 'span', 'Holdings ' + size(item.holdings));
    label(details, 'span', checked);
    for (const value of [item.chart, item.holdings, item.total]) {
      const cell = row.insertCell();
      cell.textContent = size(value);
      cell.title = count(value, 'byte');
    }
    const updated = row.insertCell();
    updated.textContent = checked;
    updated.title = time?.toLocaleString() || 'No history saved yet';
    const button = label(row.insertCell(), 'button', '', 'delete');
    button.title = 'Clear ' + item.title;
    button.setAttribute('aria-label', button.title);
    button.append(find('#trash').content.cloneNode(true));
    button.onclick = () => ask([item]);
  }
  updateSelection();
}

async function refresh() {
  // A focus event and a cache notification can race. Only the newest
  // result may replace the table, selection and status message.
  const current = ++sequence;
  try {
    const rows = await EventStorage.list();
    if (sequence !== current) return;
    events = rows;
    const ids = new Set(rows.map((row) => row.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    const total = sum(events, 'total');
    find('#total').textContent = size(total);
    find('#count').textContent =
      count(events.length, 'event') + ' · ' + count(sum(events, 'markets'), 'market');
    for (const key of ['chart', 'holdings']) {
      const bytes = sum(events, key);
      find('#' + key).textContent = size(bytes);
      find('#' + key + '-segment').style.width = (100 * bytes) / (total || 1) + '%';
    }
    clearAll.disabled = !events.length;
    error.hidden = true;
    render();
  } catch {
    if (sequence !== current) return;
    empty.hidden = true;
    error.hidden = false;
    error.textContent = 'Could not read storage. Reopen this page to retry.';
  }
}

function ask(items) {
  if (!items.length) return;
  // Freeze exactly the IDs the user saw, even if another tab saves an event
  // while this confirmation is open.
  pending = items.map((e) => e.id);
  const name = items.length === 1 ? '“' + items[0].title + '”' : count(items.length, 'event');
  find('#details').textContent =
    'Remove ' +
    size(sum(items, 'total')) +
    ' for ' +
    name +
    '? Open charts stay visible. Reloading an event downloads its history again.';
  dialog.showModal();
}

find('#cancel').onclick = () => dialog.close();
dialog.oncancel = (event) => {
  if (confirmButton.disabled) event.preventDefault();
};
confirmButton.onclick = async () => {
  confirmButton.disabled = find('#cancel').disabled = true;
  try {
    await EventStorage.remove(pending);
    find('#status').textContent = 'Cleared cached data for ' + count(pending.length, 'event') + '.';
    pending.forEach((id) => selected.delete(id));
    dialog.close();
    await refresh();
    search.focus();
  } catch {
    dialog.close();
    error.textContent = 'Could not clear the selected events. No data was removed.';
    error.hidden = false;
  } finally {
    confirmButton.disabled = find('#cancel').disabled = false;
  }
};

search.oninput = () => {
  selected.clear();
  render();
};
selectAll.onchange = () => {
  selected.clear();
  if (selectAll.checked) for (const e of shown) selected.add(e.id);
  updateSelection();
};
picked.onclick = () => ask(shown.filter((e) => selected.has(e.id)));
clearAll.onclick = () => ask(events);
for (const button of document.querySelectorAll('[data-sort]')) {
  button.onclick = () => {
    const key = button.dataset.sort;
    direction = by === key ? -direction : key === 'title' ? 1 : -1;
    by = key;
    render();
  };
}
let changeTimer;
EventStorage.changes?.addEventListener('message', () => {
  clearTimeout(changeTimer);
  if (!document.hidden && !dialog.open) changeTimer = setTimeout(refresh, 200);
});
dialog.addEventListener('close', () => {
  if (!confirmButton.disabled) refresh();
});
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
refresh();
