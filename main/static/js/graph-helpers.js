// Pure utility functions for FundTrail graph flow visualization
// Designed to run both in-browser and inside Node.js test suites.

function escapeHtml(unsafe) {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function deepCleanData(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.children) {
    node.children = node.children.map(deepCleanData).filter(Boolean);
  }
  return node;
}

function cleanTreeData(root) {
  if (!root?.children) return;
  root.children = root.children.filter(child => {
    if (!child || typeof child !== 'object' || !child.data) return false;
    const name = child.data.name;
    if (name === null || name === undefined) return false;
    cleanTreeData(child);
    return true;
  });
}

function bfsAssignLayers(root) {
  if (!root?.data) return;
  const queue = [root];
  root.data.layer = 1;
  while (queue.length > 0) {
    const node = queue.shift();
    if (!node?.data) continue;
    const currentLayer = node.data.layer || 1;
    if (node.children) {
      node.children.forEach(child => {
        if (!child?.data) return;
        child.data.layer = currentLayer + 1;
        queue.push(child);
      });
    }
  }
  if (root.descendants) {
    root.descendants().forEach(d => {
      if (d?.data && !d.data.layer) d.data.layer = 1;
    });
  }
}

function getTotalRepeatedAmount(txns) {
  if (!txns || txns.length === 0) return 0;
  const uniqueTxns = Array.from(
    new Map(txns.map(txn => [txn.txn_id, txn])).values()
  );
  return uniqueTxns.reduce((sum, txn) => sum + (Number.parseFloat(txn.amount) || 0), 0);
}

// Fix: SonarCloud javascript:S3776 — the shared tree walk + account-name filter is
// extracted so computeRepeatedAccounts/Details are each a simple aggregation pass.
// A burst parent's real children are moved to _original_children when it is
// collapsed behind a summary node, so a walk that only follows children/_children
// cannot reach anything beneath a burst — which made every account under one
// report "Account not found in the current graph".
function pushChildNodes(stack, node) {
  const seen = new Set();
  [node.children, node._children, node._original_children].forEach(list => {
    if (!list) return;
    list.forEach(child => {
      if (child && !seen.has(child)) {
        seen.add(child);
        stack.push(child);
      }
    });
  });
}

function repeatableAccountName(node) {
  const d = node.data || {};
  const name = d.name ? String(d.name).trim() : '';
  // Skip D3 grouping/summary nodes (e.g. "+ 201 successful transfers (no hold)")
  const isSummary = d.is_summary_node || (name.startsWith('+') && name.includes('transfers'));
  if (!name || name === 'N/A' || name.toUpperCase() === 'NA' || isSummary) return '';
  return name;
}

// Depth-first visit of every account node below root (root itself excluded),
// calling visit(name, nodeData) for each countable account occurrence.
function walkAccountNodes(root, visit) {
  const stack = [];
  if (root) pushChildNodes(stack, root);
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    const name = repeatableAccountName(node);
    if (name) visit(name, node.data || {});
    pushChildNodes(stack, node);
  }
}

function computeRepeatedAccounts(root) {
  const counts = new Map();
  walkAccountNodes(root, name => counts.set(name, (counts.get(name) || 0) + 1));
  const repeated = new Set();
  counts.forEach((c, name) => { if (c >= 2) repeated.add(name); });
  return repeated;
}

function computeRepeatedAccountDetails(root) {
  const map = new Map();
  walkAccountNodes(root, (name, d) => {
    let e = map.get(name);
    if (!e) { e = { count: 0, layers: new Set(), banks: new Set() }; map.set(name, e); }
    e.count += 1;
    if (d.layer != null && d.layer !== '') e.layers.add(d.layer);
    if (d.bank) e.banks.add(d.bank);
  });
  const rows = [];
  map.forEach((e, name) => {
    if (e.count >= 2) {
      rows.push({
        account: name,
        count: e.count,
        layers: [...e.layers].sort((a, b) => Number(a) - Number(b)),
        banks: [...e.banks],
      });
    }
  });
  rows.sort((a, b) => b.count - a.count);
  return rows;
}

function findPathToAccount(root, accountNumber) {
  if (!root || !accountNumber) return null;
  const target = String(accountNumber).trim();
  const stack = [{ node: root, path: [root] }];

  while (stack.length > 0) {
    const { node, path } = stack.pop();
    const name = node?.data?.name ? String(node.data.name).trim() : '';
    if (name === target) return path;

    // _original_children included: see pushChildNodes — accounts under a collapsed
    // burst node are otherwise unreachable.
    const next = [];
    pushChildNodes(next, node);

    next.forEach(child => stack.push({ node: child, path: [...path, child] }));
  }
  return null;
}

// Fix: SonarCloud javascript:S3800 — numeric parsing lives in its own function
// (number|null) so each helper has a single return type.
function filterNumericValue(column, rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const value = String(rawValue).trim();
  if (column === 'amount' || column === 'refund_amount') {
    const numeric = Number(value.replace(/[₹,\s]/g, ''));
    return Number.isFinite(numeric) ? numeric : null;
  }
  if (column === 'layer') {
    const numeric = Number(value.replace(/[^\d.-]/g, ''));
    return Number.isFinite(numeric) ? numeric : null;
  }
  return null;
}

function normalizeFilterValue(column, rawValue) {
  if (rawValue === undefined || rawValue === null) return 'N/A';
  if (column === 'amount' || column === 'refund_amount' || column === 'layer') {
    const numeric = filterNumericValue(column, rawValue);
    return numeric === null ? 'N/A' : String(numeric);
  }
  return String(rawValue).trim();
}

function getHoldSortValue(row, column) {
  switch (column) {
    case 'amount':
      return Number(row.amount ?? 0);
    case 'layer':
      return Number(row.layer ?? 0);
    case 'refund_amount':
      return Number((row.mrm ? row.mrm.refund_amount : null) ?? 0);
    case 'account_number':
      return row.account_number || '';
    case 'bank_name':
      return row.bank_name || '';
    case 'branch_name':
      return row.branch_name || '';
    case 'ifsc_code':
      return row.ifsc_code || '';
    case 'mrm_status':
      return row.mrm ? Number(row.mrm.latest_step ?? 0) : 0;
    case 'refund_type':
      return row.mrm?.refund_type || '';
    default:
      return '';
  }
}

function sortHoldRows(rows, column, direction) {
  if (!column || !direction) return rows;
  const sorted = [...rows];
  sorted.sort((a, b) => {
    const aVal = getHoldSortValue(a, column);
    const bVal = getHoldSortValue(b, column);
    if (aVal < bVal) return direction === 'asc' ? -1 : 1;
    if (aVal > bVal) return direction === 'asc' ? 1 : -1;
    return 0;
  });
  return sorted;
}

// Fix: Issue 6 — save a fetched blob. Inside the pywebview exe a normal
// blob-URL click goes nowhere (no Downloads folder), so route the bytes to the
// native Save-As dialog (window.pywebview.api.save_file). Browser: plain download.
function saveBlobCompat(blob, name) {
  // Fix: SonarCloud javascript:S7764/S6582 — globalThis + optional chaining
  const api = globalThis.pywebview?.api;
  if (api?.save_file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    }).then(dataUrl => api.save_file(dataUrl, name));
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(url);
  a.remove();
  return Promise.resolve(name);
}

// Honest download progress for fetch-based exports: read the body with byte
// progress (% when Content-Length is present; clamped — proxies can skew it).
function readBlobWithProgress(response, onProgress) {
  if (!response.body?.getReader) return response.blob();
  const total = Number(response.headers.get('Content-Length') || 0);
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  const t0 = Date.now();
  const step = () => reader.read().then((r) => {
    if (r.done) return new Blob(chunks, { type: response.headers.get('Content-Type') || '' });
    chunks.push(r.value);
    received += r.value.length;
    if (onProgress) {
      const mbps = received / 1048576 / Math.max(0.001, (Date.now() - t0) / 1000);
      onProgress(received, total, mbps);
    }
    return step();
  });
  return step();
}

// Progress toast for generated-file downloads (uses the page's toast stack,
// same lookup as graph.js showToast). Returns {update, done, fail}.
function progressToast(label) {
  let stack = document.getElementById('toastStack') || document.querySelector('.toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  const body = document.createElement('div');
  body.className = 't-msg';
  const text = document.createElement('div');
  text.textContent = `Preparing ${label}…`;
  const barWrap = document.createElement('span');
  barWrap.className = 'progress-bar';
  barWrap.style.cssText = 'display:block;width:180px;margin-top:6px;height:6px;background:#e5e7eb;border-radius:9999px;overflow:hidden';
  const bar = document.createElement('span');
  bar.style.cssText = 'display:block;height:100%;width:0%;background:#1a56db;border-radius:9999px';
  barWrap.appendChild(bar);
  body.appendChild(text);
  body.appendChild(barWrap);
  toast.appendChild(body);
  stack.appendChild(toast);
  const close = (delay) => setTimeout(() => toast.remove(), delay);
  return {
    update(received, total, mbps) {
      if (total > 0) {
        const pct = Math.min(100, Math.round((received / total) * 100));
        bar.style.width = `${pct}%`;
        const rate = mbps ? ` • ${mbps.toFixed(1)} MB/s` : '';
        text.textContent = `${label} — ${pct}%${rate}`;
      } else {
        bar.style.width = '100%';
        text.textContent = `${label} — ${(received / 1048576).toFixed(1)} MB…`;
      }
    },
    done(msg) {
      toast.className = 'toast success';
      bar.style.width = '100%';
      text.textContent = msg || `${label} — done`;
      close(4000);
    },
    fail(msg, retryFn) {
      toast.className = 'toast error';
      text.textContent = msg || `${label} — failed`;
      barWrap.remove();
      if (retryFn) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-secondary btn-sm';
        b.style.marginTop = '6px';
        b.textContent = 'Retry';
        b.addEventListener('click', () => { toast.remove(); retryFn(); });
        body.appendChild(b);
      }
      close(15000);
    }
  };
}

const helpers = {
  escapeHtml,
  deepCleanData,
  cleanTreeData,
  bfsAssignLayers,
  getTotalRepeatedAmount,
  computeRepeatedAccounts,
  computeRepeatedAccountDetails,
  findPathToAccount,
  filterNumericValue,
  normalizeFilterValue,
  getHoldSortValue,
  sortHoldRows,
  saveBlobCompat,
  readBlobWithProgress,
  progressToast
};

// Fix: SonarCloud javascript:S7764 — globalThis covers browser (=== window) and Node alike
Object.assign(globalThis, helpers);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = helpers;
}
