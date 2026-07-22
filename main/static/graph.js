// Fetching Branch data from IFSC Code. calling Razorpay IFSC API
const branchCache = new Map();
const branchPhoneCache = new Map();
const branchStateCache = new Map();
const branchDistrictCache = new Map();
const isViewer = globalThis.window === undefined ? false : Boolean(globalThis.isViewerRole);
// escapeHtml is loaded from graph-helpers.js
function showToast(message, category = 'info') {
  let stack = document.getElementById('toastStack') || document.querySelector('.toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }
  const toast = document.createElement('div');
  toast.className = `toast ${category}`;
  toast.setAttribute('role', 'status');
  
  const msgDiv = document.createElement('div');
  msgDiv.className = 't-msg';
  msgDiv.textContent = message;
  
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 't-close toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.innerHTML = '&times;';
  
  toast.appendChild(msgDiv);
  toast.appendChild(closeBtn);
  stack.appendChild(toast);
  
  const dismiss = () => {
    if (toast.classList.contains('is-hiding')) return;
    toast.classList.add('is-hiding');
    setTimeout(() => { toast.remove(); }, 220);
  };
  
  closeBtn.addEventListener('click', dismiss);
  setTimeout(dismiss, 5000);
}


async function fetchBranchInfo(ifsc) {
  if (!ifsc) return { BRANCH: 'Unknown' };
  const key = String(ifsc).toUpperCase();
  if (branchCache.has(key)) {
    return {
      BRANCH: branchCache.get(key),
      PHONE: branchPhoneCache.get(key) || '',
      STATE: branchStateCache.get(key) || 'Unknown',
      DISTRICT: branchDistrictCache.get(key) || ''
    };
  }
  let branch = '';
  let phone = '';
  let state = '';
  let district = '';
  try {
    const res = await fetch(`/ifsc_info/${encodeURIComponent(key)}`);
    if (res.ok) {
      const data = await res.json();
      branch = data?.BRANCH || data?.Branch || data?.BRANCH_NAME || data['Branch Name'] || data?.BranchName || '';
      phone = data?.PHONE || data?.Phone || data?.Contact || data?.Telephone || data['Phone No'] || data['Contact Number'] || data['PhoneNumber'] || '';
      state = data?.STATE || data?.State || data?.STATE_NAME || data?.state || '';
      district = data?.CITY2 || data?.City2 || data?.city2 || data?.DISTRICT || data?.District || data?.DISTRICT_NAME || data?.district || '';
    }
  } catch (err) {
    // Fix: SonarCloud javascript:S2486 — offline/failed lookup falls back to the
    // virtual-IFSC labels below; record why for debugging.
    console.debug('ifsc_info lookup failed for', key, err);
  }
  // Virtual UPI / merchant routing IFSCs (e.g. YESB0YBLUPI, YESB0PTMUPI, INDB0MERCHA)
  // have no physical branch in the RBI registry — label them instead of "Unknown".
  function isVirtualUpiIfsc(code) {
    if (!code) return false;
    const upper = String(code).toUpperCase();
    return upper.includes('UPI') || upper.includes('MERCH') || upper === 'NAN';
  }
  // Fix: SonarCloud javascript:S3358 — fallbacks named instead of nested ternaries
  const fallbackBranch = isVirtualUpiIfsc(key) ? 'Virtual UPI / Merchant' : 'Unknown';
  const fallbackState = isVirtualUpiIfsc(key) ? 'UPI / Merchant Node' : 'Unknown';
  const finalBranch = branch && String(branch).trim() ? String(branch).trim() : fallbackBranch;
  const finalPhone = phone || '';
  const finalState = state && String(state).trim() ? String(state).trim() : fallbackState;
  const finalDistrict = district && String(district).trim() ? String(district).trim() : '';
  branchCache.set(key, finalBranch);
  branchPhoneCache.set(key, finalPhone);
  branchStateCache.set(key, finalState);
  branchDistrictCache.set(key, finalDistrict);
  return { BRANCH: finalBranch, PHONE: finalPhone, STATE: finalState, DISTRICT: finalDistrict };
}

async function populateBranchNames(root) {
  if (!root?.descendants) return;
  const nodesWithIfsc = root.descendants().filter(n => n?.data?.ifsc);
  if (nodesWithIfsc.length === 0) return;
  const uniqueIfsc = [...new Set(nodesWithIfsc.map(n => n.data.ifsc))];
  await Promise.all(uniqueIfsc.map(ifsc => fetchBranchInfo(ifsc)));
  nodesWithIfsc.forEach(n => {
    const cachedBranch = branchCache.get(n.data.ifsc);
    n.data.branch = cachedBranch || 'Unknown';
    n.data.branch_phone = branchPhoneCache.get(n.data.ifsc) || '';
  });
}

// Setting layerwise colours of node
const layerColors = {
  1: '#A7F3D0', 2: '#F97316', 3: '#f8f7f5ff',
  4: '#f8f7f5ff', 5: '#f8f7f5ff', 6: '#f8f7f5ff',
  7: '#f8f7f5ff', 8: '#f8f7f5ff', 9: '#f8f7f5ff', 10: '#17b350ff'
};;

const tooltip = d3.select('.tooltip');
const detailsPanel = document.getElementById('detailsPanel');
const detailsContent = document.getElementById('detailsContent');
const closeBtn = document.getElementById('closeDetails');
closeBtn.onclick = () => detailsPanel.style.display = 'none';

const leftPanel = document.getElementById('leftPanel');
const leftContent = document.getElementById('leftContent');
const closeLeft = document.getElementById('closeLeftPanel');
closeLeft.onclick = () => leftPanel.style.display = 'none';

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (detailsPanel) detailsPanel.style.display = 'none';
    if (leftPanel) leftPanel.style.display = 'none';
    if (typeof closeHoldModal === 'function') closeHoldModal();
    const repeatOverlay = document.getElementById('repeatModalOverlay');
    if (repeatOverlay) repeatOverlay.style.display = 'none';
    const summaryPanel = document.getElementById('summaryPanel');
    if (summaryPanel) summaryPanel.style.display = 'none';
  }
});

// Put on hold modal elements
const holdModalOverlay = document.getElementById('holdModalOverlay');
const holdTableBody = document.getElementById('holdTableBody');
const holdStatusText = document.getElementById('holdStatusText');
const closeHoldModalBtn = document.getElementById('closeHoldModal');

// Fix: Issue 4 — funnel popover machinery replaced by initFilterBar (filter-bar.js)
let holdRowsData = [];

// Fix: Issue 6 — graph page loads no app.js, so intercept the Case-Excel anchor
// here: inside the exe, fetch the bytes and open the native Save-As dialog.
(function () {
  const dlBtn = document.getElementById('downloadExcelBtn');
  if (!dlBtn) return;
  dlBtn.addEventListener('click', (e) => {
    // Fix: SonarCloud javascript:S6582/S2681/S7735 — optional chaining + positive branch
    const api = globalThis.pywebview?.api;
    if (!api?.save_file) return; // browser: normal download
    e.preventDefault();
    const href = dlBtn.getAttribute('href');
    fetch(href, { credentials: 'same-origin' })
      .then(r => {
        if (r.ok) { return r.blob(); }
        throw new Error('HTTP ' + r.status);
      })
      .then(blob => saveBlobCompat(blob, `Case_${typeof ackNo !== 'undefined' ? ackNo : 'export'}.xlsx`))
      .catch(err => showToast('Download failed: ' + (err?.message || err), 'error'));
  });
})();

if (closeHoldModalBtn) {
  closeHoldModalBtn.onclick = closeHoldModal;
}
if (holdModalOverlay) {
  holdModalOverlay.addEventListener('click', (e) => {
    if (e.target === holdModalOverlay) closeHoldModal();
  });
}

let width, height, svg, g, currentRoot = null;
let isFirstDraw = true;
let expandAllActive = false;
svg = d3.select('#treeSvg');
g = svg.append('g').attr('transform', 'translate(80,80)');
// Wider zoom-out range so very wide cases (many sibling accounts) fit on screen.
// Stored on window so the on-screen +/- / fit / pad controls can drive it.
globalThis.zoomBehavior = d3.zoom().scaleExtent([0.04, 4]).on('zoom', e => g.attr('transform', e.transform));
svg.call(globalThis.zoomBehavior);
globalThis.graphSvg = svg;
globalThis.graphG = g;

async function openHoldPopup() {
  if (!holdModalOverlay) return;
  holdModalOverlay.style.display = 'flex';
  if (holdStatusText) holdStatusText.textContent = 'Loading...';
  if (holdTableBody) holdTableBody.textContent = '';

  try {
    const res = await fetch(`/put_on_hold_transactions/${ackNo}`);
    if (!res.ok) throw new Error('Failed to fetch hold transactions');
    const data = await res.json();

    // Data now already includes branch_name from backend
    renderHoldTable(data || []);
  } catch (err) {
    console.error('Error loading hold transactions', err);
    if (holdStatusText) holdStatusText.textContent = 'Failed to load put-on-hold transactions.';
  }

  // Viewer: make hold modal read-only
  if (isViewer && holdModalOverlay) {
    holdModalOverlay.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
    const saveBtn = holdModalOverlay.querySelector('button[type="submit"]');
    if (saveBtn) saveBtn.style.display = 'none';
  }
}

function closeHoldModal() {
  if (holdModalOverlay) holdModalOverlay.style.display = 'none';
}

function renderHoldTable(rows) {
  if (!holdTableBody) return;
  holdRowsData = rows || [];

  if (!holdRowsData || holdRowsData.length === 0) {
    holdTableBody.textContent = '';
    if (holdStatusText) holdStatusText.textContent = 'No put-on-hold transactions found for this complaint.';
    return;
  }

  if (holdStatusText) holdStatusText.textContent = '';
  renderHoldRows();

  // Fix: Issue 4 — reusable filter bar (search + dropdowns + amount range + sort)
  if (typeof initFilterBar === 'function') {
    initFilterBar('hold-table', {
      search: ['account', 'bank', 'branch'],
      dropdowns: ['bank', 'state', 'mrm_status'],
      amountRange: true,
      sortable: true,
      countLabel: 'Showing {x} of {y} entries'
    });
  }
}

function formatHoldValue(row, column) {
  switch (column) {
    case 'account_number':
      return row.account_number || 'N/A';
    case 'bank_name':
      return row.bank_name || 'N/A';
    case 'branch_name':
      return row.branch_name || 'N/A';
    case 'ifsc_code':
      return row.ifsc_code || 'N/A';
    case 'amount':
      return `₹${Number(row.amount ?? 0).toLocaleString('en-IN')}`;
    case 'mrm_status':
      if (row.mrm?.latest_label) {
        return `${row.mrm.latest_label} (Stage ${row.mrm.latest_step})`;
      }
      return 'Not Started';
    case 'refund_type':
      return row.mrm?.refund_type || 'N/A';
    case 'refund_amount': {
      // Fix: SonarCloud javascript:S6836/S7735 — braced case block, positive condition
      const val = row.mrm ? row.mrm.refund_amount : null;
      return val == null ? 'N/A' : `₹${Number(val).toLocaleString('en-IN')}`;
    }
    case 'layer':
      return row.layer == null ? 'N/A' : String(row.layer);
    default:
      return '';
  }
}

// normalizeFilterValue, getHoldSortValue, and sortHoldRows are loaded from graph-helpers.js

// Fix: Issue 4 — render ALL rows once; filtering/sorting is done in the DOM by initFilterBar
function renderHoldRows() {
  if (!holdTableBody) return;
  holdTableBody.textContent = '';

  const fragment = document.createDocumentFragment();

  holdRowsData.forEach((row, idx) => {
    const tr = document.createElement('tr');

    // Checkbox
    const tdCheck = document.createElement('td');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'hold-row-select';
    checkbox.dataset.accountNumber = row.account_number || '';
    tdCheck.appendChild(checkbox);
    tr.appendChild(tdCheck);

    // Index
    const tdIndex = document.createElement('td');
    tdIndex.textContent = idx + 1;
    tr.appendChild(tdIndex);

    // Account Number Link
    const tdAccount = document.createElement('td');
    const link = document.createElement('a');
    link.href = '#';
    link.className = 'hold-account-link';
    link.dataset.accountNumber = row.account_number || '';
    link.textContent = row.account_number || 'N/A';
    tdAccount.appendChild(link);
    tr.appendChild(tdAccount);

    // Other Columns (state added for the filter bar State dropdown)
    const columns = [
      row.bank_name || 'N/A',
      row.branch_name || 'N/A',
      row.state || 'N/A',
      row.ifsc_code || 'N/A',
      formatHoldValue(row, 'amount'),
      formatHoldValue(row, 'mrm_status'),
      formatHoldValue(row, 'refund_type'),
      formatHoldValue(row, 'refund_amount'),
      row.layer || 'N/A'
    ];

    columns.forEach(text => {
      const td = document.createElement('td');
      td.textContent = text;
      tr.appendChild(td);
    });

    fragment.appendChild(tr);
  });

  holdTableBody.appendChild(fragment);

  holdTableBody.querySelectorAll('.hold-account-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const acc = link.dataset.accountNumber;
      // Close the modal FIRST: expandHoldAccount redraws and highlights the node
      // behind this overlay, so without this the link looked dead — and the
      // "Account not found in the current graph" toast was hidden too.
      if (typeof closeHoldModal === 'function') closeHoldModal();
      expandHoldAccount(acc);
    });
  });

  // No per-row letter buttons; header edit (pencil) opens the letter popup for selected rows
}

// ── Repeated accounts ──────────────────────────────────────────────────────
// A "repeated account" is the SAME account number that appears as a node in TWO
// OR MORE distinct positions of the fund trail — i.e. a mule / intermediary that
// the money passes through more than once (across branches or layers). A normal
// SPLIT (one account sending onward to several children) leaves that account as a
// SINGLE node, so it is correctly NOT flagged here. Computed once per loaded tree
// (the set never changes when nodes are merely expanded/collapsed).
let repeatedAccounts = new Set();

// computeRepeatedAccounts and computeRepeatedAccountDetails are loaded from graph-helpers.js

// Button handler: open a list modal (like Put-on-Hold) of the repeated accounts.
// It does NOT mass-expand/redraw the tree (which made nodes appear to "vanish");
// the consistent purple marking stays as-is, and each row's Locate button expands
// to that account on demand. Returns the count for the toast.
// Fix: SonarCloud javascript:S3776 — findRepeatedAccounts' row building and async
// resolution are extracted into focused helpers; behaviour is unchanged.
//
// Full-hierarchy traversal: unlike .descendants(), this also walks collapsed
// (_children) and isolated-path (_original_children) branches so every
// occurrence of the account is found for location resolution.
function findNodesInFullHierarchy(node, accountNumber) {
  const matches = [];
  const target = String(accountNumber).trim();
  function traverse(n) {
    if (!n) return;
    const name = n.data?.name ? String(n.data.name).trim() : '';
    if (name === target) {
      matches.push(n);
    }
    if (n.children) n.children.forEach(traverse);
    if (n._children) n._children.forEach(traverse);
    if (n._original_children) n._original_children.forEach(traverse);
  }
  traverse(node);
  return matches;
}

async function resolveRepeatLocations(matchingNodes) {
  const locations = [];
  for (const n of matchingNodes) {
    const ifsc = n.data.ifsc;
    if (!ifsc) continue;
    const info = await fetchBranchInfo(ifsc);
    const state = info?.STATE || 'Unknown';
    const district = info?.DISTRICT || '';
    let locStr = state;
    if (state.toLowerCase().includes('Sample State') || state.toLowerCase().includes('Sample State')) {
      locStr = district?.trim() ? `Sample State (${district.trim()})` : 'Sample State';
    }
    if (locStr && !locations.includes(locStr)) {
      locations.push(locStr);
    }
  }
  // Hide "Unknown" whenever at least one real location resolved
  let filteredLocations = locations.filter(loc => loc !== 'Unknown');
  if (filteredLocations.length === 0 && locations.includes('Unknown')) {
    filteredLocations = ['Unknown'];
  }
  return filteredLocations;
}

async function fetchOtherCasesText(account) {
  try {
    const res = await fetch(`/account_cases/${encodeURIComponent(account)}`);
    if (res.ok) {
      const data = await res.json();
      const otherAcks = (data?.ack_nos || []).filter(ack => String(ack).trim() !== String(ackNo).trim());
      if (otherAcks.length > 0) {
        return otherAcks.join(', ');
      }
    }
  } catch (err) {
    console.error('Error fetching other cases:', err);
  }
  return 'None';
}

async function resolveRepeatRow({ rowData, cell, casesCell }) {
  const matchingNodes = findNodesInFullHierarchy(currentRoot, rowData.account);
  const filteredLocations = await resolveRepeatLocations(matchingNodes);
  if (cell) {
    cell.textContent = filteredLocations.join(', ') || '—';
    cell.style.color = '';
    cell.style.fontStyle = '';
  }
  const otherCasesText = await fetchOtherCasesText(rowData.account);
  if (casesCell) {
    casesCell.textContent = otherCasesText;
    casesCell.style.color = otherCasesText === 'None' ? '#94a3b8' : '#ef4444';
    casesCell.style.fontWeight = otherCasesText === 'None' ? 'normal' : 'bold';
    casesCell.style.fontStyle = '';
  }
}

function buildRepeatRow(tbody, r, i) {
  const tr = document.createElement('tr');
  tr.innerHTML =
    `<td style="padding:6px 10px;">${i + 1}</td>` +
    `<td style="padding:6px 10px;font-family:monospace;">${escapeHtml(r.account)}</td>` +
    `<td style="padding:6px 10px;">${escapeHtml(r.banks.join(', ') || '—')}</td>` +
    `<td style="padding:6px 10px;text-align:center;">${r.count}</td>` +
    `<td style="padding:6px 10px;">${escapeHtml(r.layers.join(', ') || '—')}</td>` +
    `<td class="repeat-location-cell" style="padding:6px 10px;color:#94a3b8;font-style:italic;">Loading...</td>` +
    `<td class="repeat-cases-cell" style="padding:6px 10px;color:#94a3b8;font-style:italic;">Checking...</td>` +
    `<td style="padding:6px 10px;"></td>`;
  const btn = document.createElement('button');
  btn.textContent = 'Locate';
  btn.style.cssText =
    'background:#7c3aed;color:#fff;border:none;padding:4px 12px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;';
  btn.onclick = () => locateRepeatedAccount(r.account);
  tr.lastElementChild.appendChild(btn);
  tbody.appendChild(tr);
  return {
    rowData: r,
    cell: tr.querySelector('.repeat-location-cell'),
    casesCell: tr.querySelector('.repeat-cases-cell')
  };
}

function findRepeatedAccounts() {
  if (!currentRoot) return 0;
  repeatedAccounts = computeRepeatedAccounts(currentRoot); // keep marking in sync
  const rows = computeRepeatedAccountDetails(currentRoot);

  const tbody = document.getElementById('repeatTableBody');
  const empty = document.getElementById('repeatEmpty');
  const overlay = document.getElementById('repeatModalOverlay');
  if (tbody) {
    tbody.innerHTML = '';
    const rowElements = rows.map((r, i) => buildRepeatRow(tbody, r, i));
    // Resolve locations and cross-case matches in the background
    rowElements.forEach(resolveRepeatRow);
  }
  if (empty) empty.style.display = rows.length ? 'none' : 'block';
  if (overlay) overlay.style.display = 'flex';
  // Fix: Issue 4 — reusable filter bar on the repeated-accounts list
  if (typeof initFilterBar === 'function') {
    initFilterBar('repeated-table', {
      search: ['account', 'bank'],
      dropdowns: ['bank'],
      customRange: { key: 'count', label: 'Times seen (min/max)' },
      sortable: true,
      countLabel: 'Showing {x} of {y} accounts'
    });
  }
  return rows.length;
}

// From a Repeated Accounts list row: close the modal, expand to that account and
// highlight it (reuses the hold-account expand/highlight machinery).
function locateRepeatedAccount(acc) {
  const overlay = document.getElementById('repeatModalOverlay');
  if (overlay) overlay.style.display = 'none';
  if (typeof expandHoldAccount === 'function') expandHoldAccount(acc);
}

// findPathToAccount is loaded from graph-helpers.js

function expandNodesInPath(path) {
  if (!path) return;
  path.forEach(n => {
    if (n._children) {
      n.children = n._children;
      n._children = null;
    }
  });
}

let holdPulseTimer = null;

// Stop the Locate pulse everywhere (single owner of the highlight lifetime).
function stopHoldPulse() {
  if (holdPulseTimer) { clearTimeout(holdPulseTimer); holdPulseTimer = null; }
  if (g) g.selectAll('.node rect.hold-highlight').classed('hold-highlight', false);
  if (svg) svg.on('pointerdown.holdPulse', null);
}

function highlightHoldNode(accountNumber) {
  if (!g || !accountNumber) return;
  // Fix: Locate pulse — stop any node currently pulsing so only one pulses at a time
  stopHoldPulse();
  let matchedNodes = [];
  g.selectAll('.node').each(function (d) {
    const name = d?.data?.name ? String(d.data.name).trim() : '';
    if (name === String(accountNumber).trim()) {
      const rect = d3.select(this).select('rect');
      const rectNode = rect.node();
      // Fix: force reflow so a repeat Locate on the same node restarts the animation
      // Fix: SonarCloud javascript:S3735 — plain call (return value intentionally unused)
      if (rectNode) rectNode.getBoundingClientRect();
      rect.classed('hold-highlight', true);
      matchedNodes.push(d);
    }
  });
  // JS-owned pulse lifetime: 15s or the next click on the graph — deterministic on
  // every machine (animationend + prefers-reduced-motion made it stop after ~3s or
  // instantly depending on the laptop's OS animation settings).
  holdPulseTimer = setTimeout(stopHoldPulse, 15000);
  if (svg) svg.on('pointerdown.holdPulse', stopHoldPulse);

  if (matchedNodes.length === 1 && svg) {
    const matchedNode = matchedNodes[0];
    const svgNode = svg.node();
    const width = svgNode.clientWidth || 1200;
    const height = svgNode.clientHeight || 800;
    const scale = 0.85; // A clean zoom level for details
    const translateX = (width / 2) - (matchedNode.x * scale);
    const translateY = (height / 2) - (matchedNode.y * scale);

    svg.transition()
      .duration(800)
      .call(
        globalThis.zoomBehavior.transform,
        d3.zoomIdentity.translate(translateX, translateY).scale(scale)
      );
  } else if (matchedNodes.length > 1 && svg) {
    // Zoom and pan to fit all matched nodes in view!
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    matchedNodes.forEach(d => {
      if (d.x < minX) minX = d.x;
      if (d.x > maxX) maxX = d.x;
      if (d.y < minY) minY = d.y;
      if (d.y > maxY) maxY = d.y;
    });

    const svgNode = svg.node();
    const width = svgNode.clientWidth || 1200;
    const height = svgNode.clientHeight || 800;

    // Pad the bounds slightly
    const dx = maxX - minX || 250;
    const dy = maxY - minY || 140;
    const x = (minX + maxX) / 2;
    const y = (minY + maxY) / 2;

    const padding = 120; // safe padding
    const scaleX = (width - padding * 2) / dx;
    const scaleY = (height - padding * 2) / dy;
    let scale = Math.min(scaleX, scaleY);
    scale = Math.max(0.12, Math.min(scale, 0.8)); // restrict bounds

    const translateX = (width / 2) - (x * scale);
    const translateY = (height / 2) - (y * scale);

    svg.transition()
      .duration(800)
      .call(
        globalThis.zoomBehavior.transform,
        d3.zoomIdentity.translate(translateX, translateY).scale(scale)
      );
  }
}

function restoreOriginalChildren() {
  if (!currentRoot) return;
  currentRoot.descendants().forEach(n => {
    if (n._original_children) {
      n.children = n._original_children;
      delete n._original_children;
    }
  });
}

function findAllPathsToAccount(root, accountNumber) {
  if (!root || !accountNumber) return [];
  const target = String(accountNumber).trim();
  const foundPaths = [];
  const stack = [{ node: root, path: [root] }];

  while (stack.length > 0) {
    const { node, path } = stack.pop();
    const name = node?.data?.name ? String(node.data.name).trim() : '';
    if (name === target) {
      foundPaths.push(path);
    }

    // _original_children included: a collapsed burst parent stores its real
    // children there, so omitting it made every account beneath a burst report
    // "Account not found in the current graph".
    const next = [];
    const seen = new Set();
    [node.children, node._children, node._original_children].forEach(list => {
      if (!list) return;
      list.forEach(child => {
        if (child && !seen.has(child)) {
          seen.add(child);
          next.push(child);
        }
      });
    });
    next.forEach(child => stack.push({ node: child, path: [...path, child] }));
  }
  return foundPaths;
}

// Fix: SonarCloud javascript:S3776 — per-edge expansion extracted from expandHoldAccount.
// Burst parents keep only the path child (+ summary node at the end); normal parents
// expand all siblings.
function expandPathEdge(parentNode, childNode) {
  if (parentNode.burst) {
    // Save the original children array for this burst node
    if (!parentNode._original_children) {
      parentNode._original_children = parentNode.children || parentNode._children || [];
    }
    // Find the summary node if it exists
    const summaryNode = parentNode._original_children.find(c => c.data.is_summary_node);

    // Get current children or start empty, without the summary node
    let currentChildren = (parentNode.children || []).filter(c => c !== summaryNode);

    // Append the new child path node if not already present
    if (!currentChildren.includes(childNode)) {
      currentChildren.push(childNode);
    }

    // Append the summary node back to the end
    if (summaryNode) {
      currentChildren.push(summaryNode);
    }

    parentNode.children = currentChildren;
    parentNode._children = null;
  } else if (parentNode._children) {
    // Expand non-burst parent nodes in the path normally (keep all siblings)
    parentNode.children = parentNode._children;
    parentNode._children = null;
  }
}

function expandHoldAccount(accountNumber) {
  const paths = findAllPathsToAccount(currentRoot, accountNumber);
  if (!paths || paths.length === 0) {
    showToast('Account not found in the current graph.', 'error');
    return;
  }

  // For each path we found, expand every parent->child edge along it
  paths.forEach(path => {
    for (let i = 0; i < path.length - 1; i++) {
      expandPathEdge(path[i], path[i + 1]);
    }
  });

  drawTree(currentRoot);
  highlightHoldNode(accountNumber);
}

// Auto-expand the ancestor path of every Put-On-Hold node so hold accounts are
// visible immediately after load, WITHOUT fully expanding the tree. Reuses the
// existing collapsed-child model (_children) and d3's persistent .parent refs.
// Guarded: any failure degrades to the default collapsed view (graph still loads).
function expandHoldPaths(root) {
  try {
    if (!root) return;
    // Walk the whole hierarchy (including collapsed _children) to find hold nodes.
    const stack = [root];
    const holdNodes = [];
    while (stack.length) {
      const n = stack.pop();
      if (n.data?.hold_info) holdNodes.push(n);
      // _original_children included so hold nodes under a collapsed burst are
      // found too (same gap that broke the Put-on-Hold account links).
      if (n.children) stack.push(...n.children);
      if (n._children) stack.push(...n._children);
      if (n._original_children) stack.push(...n._original_children);
    }
    // For each hold node, expand only its ancestor chain (not its own subtree).
    holdNodes.forEach(h => {
      let n = h.parent;
      while (n) {
        if (n._children) {
          n.children = n._children;
          n._children = null;
        }
        n = n.parent;
      }
    });
  } catch (e) {
    console.error('expandHoldPaths failed; falling back to default expansion', e);
  }
}

// cleanTreeData is loaded from graph-helpers.js

function resizeTree() {
  const headerH = document.querySelector('header')?.clientHeight || 0;
  width = globalThis.innerWidth;
  height = globalThis.innerHeight - headerH;
  svg.attr('width', width).attr('height', height);
}
globalThis.addEventListener('resize', () => {
  resizeTree();
  drawTree(currentRoot);
});
resizeTree();

// Fix: SonarCloud javascript:S7721 — hoisted out of the load chain to the outer scope.
function hideGraphLoader() {
  const loader = document.getElementById('graphLoader');
  if (loader) {
    loader.style.opacity = '0';
    setTimeout(() => loader.remove(), 300);
  }
}

// Shared "message instead of graph" renderer (was copy-pasted five times).
function showChartMessage(message) {
  const chartEl = document.getElementById('chart');
  if (!chartEl) return;
  chartEl.textContent = '';
  const msgDiv = document.createElement('div');
  msgDiv.style.cssText = 'text-align:center; padding:50px; font-size:18px; color:#666;';
  msgDiv.textContent = message;
  chartEl.appendChild(msgDiv);
}

function graphLoadErrorMessage(error) {
  if (error.message.includes('500')) {
    return 'Server error occurred while processing graph data. Please contact support.';
  }
  if (error.message.includes('403')) {
    return 'Access Denied: You are not authorized to view this case.';
  }
  if (error.message.includes('404')) {
    return 'Graph data not found. Please check the Acknowledgement No.';
  }
  return 'Error loading graph data. Please try again later. ' + error.message;
}

// Fix: SonarCloud javascript:S7785 — async/await instead of a promise chain.
async function loadGraphData() {
  try {
    const res = await fetch(`/graph_data/${ackNo}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }
    const data = await res.json();
    if (!data || data.error) {
      showChartMessage(data?.error || 'No graph data found for this Acknowledgement No.');
      return;
    }
    globalThis.graphData = data; // Set global for statewise summary modal

    // deepCleanData is loaded from graph-helpers.js
    const cleanedData = deepCleanData(data);
    if (!cleanedData?.children || cleanedData.children.length === 0) {
      console.log('No valid graph data found - cleanedData:', cleanedData);
      showChartMessage('No valid graph data found for this Acknowledgement No.');
      return;
    }

    const root = d3.hierarchy(cleanedData);
    if (!root?.children || root.children.length === 0) {
      showChartMessage('No valid graph data found for this Acknowledgement No.');
      return;
    }

    cleanTreeData(root);
    bfsAssignLayers(root);
    processBurstNodes(root);
    if (!root.children || root.children.length === 0) {
      showChartMessage('No valid graph data found for this Acknowledgement No.');
      return;
    }
    root.descendants().forEach(d => {
      if (d.depth > 0) {
        d._children = d.children;
        d.children = null;
      }
    });
    // Smart auto-expansion: reveal every Put-On-Hold account by expanding only the
    // branches that lead to one (the rest stay collapsed). Manual collapse/expand
    // and hold-highlighting behaviour are unaffected.
    // expandHoldPaths(root);
    let count = 1;
    root.children?.forEach(child => {
      child.data.victim_label = `Victim ${count++}`;
    });
    currentRoot = root;
    // Flag mule/intermediary accounts that re-appear in the trail (computed once;
    // stable across expand/collapse). The fill logic colours these nodes purple.
    repeatedAccounts = computeRepeatedAccounts(root);

    await populateBranchNames(root);
    drawTree(root);
    setTimeout(() => {
      drawTree(root);
      hideGraphLoader();
    }, 80);
  } catch (error) {
    // Hide loader on error too (immediately, no fade)
    const loader = document.getElementById('graphLoader');
    if (loader) loader.remove();

    console.error('Error fetching graph data:', error);
    showChartMessage(graphLoadErrorMessage(error));
  }
}
loadGraphData();

// bfsAssignLayers and getTotalRepeatedAmount are loaded from graph-helpers.js

function processBurstNodes(root) {
  if (!root) return;
  root.descendants().forEach(d => {
    const originalChildren = d.children || [];
    if (originalChildren.length >= 20) {
      d.burst = true;
      d.burst_total_count = originalChildren.length;
      
      const holdChildren = originalChildren.filter(c => c.data.hold_info);
      const otherChildren = originalChildren.filter(c => !c.data.hold_info);
      
      if (otherChildren.length > 0) {
        const summaryData = {
          name: `+ ${otherChildren.length} successful transfers (no hold)`,
          is_summary_node: true,
          parent_acc: d.data.name,
          other_txns_count: otherChildren.length,
          other_children_data: otherChildren.map(c => c.data)
        };
        const summaryNode = d3.hierarchy(summaryData);
        summaryNode.parent = d;
        summaryNode.depth = d.depth + 1;
        summaryNode.data.layer = d.data.layer + 1;
        
        d.children = [...holdChildren, summaryNode];
      }
    }
  });
}

function getHoldDescendants(node) {
  const result = [];
  function traverse(n) {
    if (n !== node && n.data?.hold_info) {
      result.push(n);
    }
    const kids = n._original_children || n.children || n._children || [];
    kids.forEach(traverse);
  }
  traverse(node);
  return result;
}

function showBurstHoldPopup(node) {
  const holdChildren = getHoldDescendants(node);
  
  const existing = document.getElementById('burstHoldModal');
  if (existing) existing.remove();
  
  const modal = document.createElement('div');
  modal.id = 'burstHoldModal';
  modal.style.cssText = `
    position: fixed;
    top: 0; left: 0; width: 100%; height: 100%;
    background: rgba(15, 23, 42, 0.6);
    backdrop-filter: blur(4px);
    display: flex; align-items: center; justify-content: center;
    z-index: 9999;
  `;
  
  let listHtml = '';
  if (holdChildren.length === 0) {
    listHtml = `
      <div style="text-align:center; padding:20px; color:var(--text-secondary,#64748b);">
        No put-on-hold accounts found under this node.
      </div>
    `;
  } else {
    listHtml = holdChildren.map(c => {
      const layerVal = (c.data.layer !== undefined && c.data.layer >= 2) ? (c.data.layer - 2) : (c.data.layer || '—');
      
      // Determine if the node is currently fully expanded/open on the graph
      let isOpen = true;
      let curr = c;
      while (curr && curr.parent) {
        if (!curr.parent.children?.includes(curr)) {
          isOpen = false;
          break;
        }
        curr = curr.parent;
      }
      
      const statusBadge = isOpen 
        ? `<span style="font-size:11px; background:#dcfce7; color:#15803d; padding:2px 6px; border-radius:4px; font-weight:600; margin-right:4px;">🟢 Open</span>` 
        : '';

      return `
        <div class="burst-hold-item" style="
          padding: 12px 16px;
          border: 1px solid var(--border,#e2e8f0);
          border-radius: 8px;
          background: var(--white,#fff);
          margin-bottom: 10px;
          transition: all 0.2s;
        ">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:600; font-family:monospace; color:var(--text-primary,#1e293b);">${escapeHtml(c.data.name)}</span>
            <div style="display:flex; align-items:center; gap:6px;">
              ${statusBadge}
              <button class="burst-hold-view-btn" style="
                background: var(--brand,#8b5cf6);
                color: #ffffff;
                border: none;
                padding: 4px 10px;
                border-radius: 6px;
                cursor: pointer;
                font-size: 12px;
                font-weight: 600;
              ">View</button>
            </div>
          </div>
          <div style="font-size:12px; color:var(--text-secondary,#64748b);">
            Bank: ${escapeHtml(c.data.bank || '—')} | IFSC: ${escapeHtml(c.data.ifsc || '—')}
          </div>
          <div style="font-size:12px; font-weight:600; color:var(--success,#16a34a); margin-top:4px;">
            Hold Amount: ₹${Number(c.data.hold_info.amount || 0).toLocaleString('en-IN')} (Layer: ${layerVal})
          </div>
        </div>
      `;
    }).join('');
  }
  
  modal.innerHTML = `
    <div style="
      background: var(--white,#fff);
      border: 1px solid var(--border,#e2e8f0);
      border-radius: 16px;
      width: 90%; max-width: 460px;
      padding: 24px;
      box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04);
    ">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
        <h3 style="margin:0; font-size:16px; color:var(--text-primary,#1e293b);">POH Accounts (${holdChildren.length})</h3>
        <button class="burst-hold-close" style="
          background:none; border:none; font-size:20px; cursor:pointer; color:var(--text-secondary,#94a3b8);
        ">&times;</button>
      </div>
      <p style="font-size:12px; color:var(--text-secondary,#64748b); margin-bottom:16px; line-height:1.4;">
        Click on any account below to expand the graph to that layer and highlight the node.
      </p>
      <div style="max-height:320px; overflow-y:auto; padding-right:4px;">
        ${listHtml}
      </div>
    </div>
  `;
  
  document.body.appendChild(modal);
  
  // Attach event listeners dynamically to avoid CSP inline onclick script blocks
  const closeBtn = modal.querySelector('.burst-hold-close');
  if (closeBtn) {
    closeBtn.onclick = () => {
      modal.remove();
    };
  }
  
  const viewBtns = modal.querySelectorAll('.burst-hold-view-btn');
  viewBtns.forEach((btn, idx) => {
    btn.onclick = () => {
      modal.remove();
      const accName = holdChildren[idx].data.name;
      expandHoldAccount(accName);
    };
  });
  
  const style = document.createElement('style');
  // CSP style-src is nonce-based now (ZAP 10055 fix): reuse the page's nonce so
  // this injected sheet isn't blocked. (.nonce is the IDL property; the attribute
  // itself is hidden from getAttribute by the browser.)
  style.nonce = document.querySelector('script[nonce],style[nonce]')?.nonce || '';
  style.id = 'burstHoldStyle';
  style.innerHTML = `
    .burst-hold-item:hover {
      border-color: var(--brand,#2451d6) !important;
      background: var(--bg,#f8fafc) !important;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);
    }
    [data-theme="dark"] #burstHoldModal > div {
      background: #1e293b !important;
      border-color: #334155 !important;
    }
    [data-theme="dark"] .burst-hold-item {
      background: #0f172a !important;
      border-color: #334155 !important;
    }
    [data-theme="dark"] .burst-hold-item:hover {
      background: #1e293b !important;
      border-color: var(--brand,#3b82f6) !important;
    }
  `;
  const oldStyle = document.getElementById('burstHoldStyle');
  if (oldStyle) oldStyle.remove();
  document.head.appendChild(style);
}

globalThis.selectBurstHoldAccount = (acc) => {
  const modal = document.getElementById('burstHoldModal');
  if (modal) modal.remove();
  if (typeof expandHoldAccount === 'function') {
    expandHoldAccount(acc);
  }
};

function toggleCollapse(d) {
  if (d.children) {
    d._children = d.children;
    d.children = null;
  } else if (d._children) {
    d.children = d._children;
    d._children = null;
  }
}

/**
 * Toggle expansion for the whole tree.
 * When expanded, every non-burst node reveals its children.
 * When collapsed, we hide children for all non-root nodes.
 */
// Guards a reveal animation so rapid re-clicks don't start two loops at once.
let expandAllAnimating = false;

function toggleExpandAllNodes() {
  if (!currentRoot) return false;

  restoreOriginalChildren();
  expandAllActive = !expandAllActive;

  const btn = document.getElementById('expandAllBtn');
  if (btn) {
    btn.title = expandAllActive ? 'Collapse All Nodes' : 'Expand All Nodes';
    btn.setAttribute('aria-label', btn.title);
  }

  // ── COLLAPSE: cheap (fewer nodes to draw), do it in one pass. Also flips
  //    expandAllActive=false, which signals any in-flight expand animation to stop.
  if (!expandAllActive) {
    const collapse = (node) => {
      if (!node) return;
      const kids = node.children || node._children || [];
      kids.forEach(collapse);
      if (node.children) {
        node._children = node.children;
        node.children = null;
      }
    };
    (currentRoot.children || []).forEach(collapse);
    drawTree(currentRoot);
    return expandAllActive;
  }

  // ── EXPAND: reveal ONE depth-level per animation frame instead of opening the
  //    whole tree synchronously (which froze the browser on large cases). Each pass
  //    opens the shallowest still-collapsed nodes, redraws, then schedules the next
  //    pass — so a big trail unfolds smoothly, layer by layer, and stays responsive.
  if (expandAllAnimating) return expandAllActive;  // a reveal is already running
  expandAllAnimating = true;

  const revealNextLayer = () => {
    if (!expandAllActive) { expandAllAnimating = false; return; }  // user collapsed mid-run

    // Fix: Issue 9e — cap visible nodes; rendering thousands of SVG nodes at
    // once freezes WebView2 on low-end hardware. Deeper branches still open
    // individually on click.
    const MAX_VISIBLE_NODES = 500;
    if (currentRoot.descendants().length >= MAX_VISIBLE_NODES) {
      expandAllAnimating = false;
      showToast(`Showing the first ${MAX_VISIBLE_NODES} nodes — click a branch to expand it further.`, 'info');
      return;
    }

    let openedAny = false;
    const queue = [currentRoot];
    while (queue.length) {
      const node = queue.shift();
      if (!node) continue;
      // Respect the burst (20+ fan-out) rule — never auto-expand those.
      if (node._children && !node.burst) {
        node.children = node._children;
        node._children = null;
        openedAny = true;
        // Its freshly revealed children are handled on the NEXT pass, so the
        // tree grows one level at a time rather than all at once.
        continue;
      }
      const kids = node.children || [];
      for (const k of kids) queue.push(k);
    }

    drawTree(currentRoot);

    if (openedAny) {
      requestAnimationFrame(() => setTimeout(revealNextLayer, 60));
    } else {
      expandAllAnimating = false;  // nothing left to open
    }
  };

  revealNextLayer();
  return expandAllActive;
}

// Fix: SonarCloud javascript:S3776 — showDetailsForNode (complexity 52) split into
// one helper per panel concern; rendering and wiring are byte-for-byte the same.
function renderSummaryNodeDetails(d) {
  let html = `
      <h3 style="margin-top:0; color:var(--brand,#2451d6);">Summarized Transfers</h3>
      <p style="font-size:12.5px; color:var(--text-secondary,#64748b); margin-bottom:15px; line-height:1.45;">
        These are the successful transfers from parent account <strong>${escapeHtml(d.data.parent_acc)}</strong> that do not have a put on hold status.
      </p>
      <div style="max-height: 400px; overflow-y: auto; border: 1px solid var(--border,#e2e8f0); border-radius: 8px; box-shadow: inset 0 1px 3px rgba(0,0,0,0.05);">
        <table style="width:100%; border-collapse:collapse; font-size:12px; text-align:left;">
          <thead>
            <tr style="background:var(--bg,#f8fafc); border-bottom:1px solid var(--border,#e2e8f0);">
              <th style="padding:10px; font-weight:600; color:var(--text-secondary,#475569);">Account / Wallet ID</th>
              <th style="padding:10px; font-weight:600; color:var(--text-secondary,#475569);">Bank</th>
              <th style="padding:10px; font-weight:600; color:var(--text-secondary,#475569); text-align:center;">Amount</th>
            </tr>
          </thead>
          <tbody>
    `;

  if (Array.isArray(d.data.other_children_data)) {
    d.data.other_children_data.forEach(item => {
      html += `
          <tr style="border-bottom:1px solid var(--border,#e2e8f0); background:var(--white,#fff);">
            <td style="padding:10px; font-family:monospace; font-weight:500;">${escapeHtml(item.name || '—')}</td>
            <td style="padding:10px; color:var(--text-secondary,#475569);">${escapeHtml(item.bank || '—')}</td>
            <td style="padding:10px; text-align:center; font-weight:600; color:var(--success,#16a34a);">₹${Number(item.amt || 0).toLocaleString('en-IN')}</td>
          </tr>
        `;
    });
  }

  html += `
          </tbody>
        </table>
      </div>
    `;

  detailsContent.innerHTML = html;

  // Hide KYC section
  const kycSection = document.getElementById('kycDetailsSection');
  if (kycSection) kycSection.style.display = "none";

  detailsPanel.style.display = 'block';
}

function buildNodeBaseHtml(d, safeId, isRepeated) {
  const branchPhone = d.data.branch_phone || branchPhoneCache.get(d.data.ifsc) || '';
  let baseHtml =
    `<div class="detail-row"><span class="label">Layer:</span> ${escapeHtml(d.data.layer - 2 || '—')}</div>` +
    `<div class="detail-row"><span class="label">Account:</span> ${escapeHtml(d.data.name || '—')}</div>` +
    `<div class="detail-row"><span class="label">IFSC:</span> ${escapeHtml(d.data.ifsc || '—')}</div>` +
    `<div class="detail-row" id="${safeId}"><span class="label">Branch:</span> ${escapeHtml(d.data.branch || branchCache.get(d.data.ifsc) || 'Unknown')}</div>` +
    `<div class="detail-row" id="${safeId}-phone"><span class="label">Branch Phone:</span> ${escapeHtml(branchPhone || '—')}</div>` +
    `<div class="detail-row"><span class="label">Bank/FI:</span> ${escapeHtml(d.data.bank || '—')}</div>`;
  if (!isRepeated) {
    baseHtml +=
      `<div class="detail-row"><span class="label">Date:</span> ${escapeHtml(d.data.date || '—')}</div>` +
      `<div class="detail-row"><span class="label">Txn ID:</span> ${escapeHtml(d.data.txid || '—')}</div>` +
      `<div class="detail-row"><span class="label">Amount:</span> ₹${escapeHtml(d.data.amt || '0.0')}</div>` +
      `<div class="detail-row"><span class="label">Disputed:</span> ₹${escapeHtml(d.data.disputed || '0.0')}</div>`;

    // Only show the letter button where a letter is actually meaningful:
    // a Put-on-Hold account (Layer-1 letters are generated from the toolbar's
    // per-bank button). For ordinary accounts the button is hidden, so there's
    // no empty-ZIP / "Bad Request" path.
    if (d.data.name && d.data.hold_info && typeof globalThis.openLetterModal === 'function' && !isViewer) {
      baseHtml += `
        <div style="text-align:center; margin-top:15px; margin-bottom: 5px;">
          <button class="generate-path-letters-btn" style="background:#10b981; color:white; border:none; padding:8px 12px; border-radius:6px; cursor:pointer; font-size:13px; font-weight:bold; width:100%; box-shadow:0 2px 4px rgba(0,0,0,0.1);" data-account="${escapeHtml(d.data.name)}">
            📜 Generate Letters (Path to Root)
          </button>
        </div>`;
    }
  }
  return baseHtml;
}

function wirePathLettersButton(d) {
  const genPathBtn = detailsContent.querySelector('.generate-path-letters-btn');
  if (!genPathBtn) return;
  genPathBtn.addEventListener('click', () => {
    const acc = genPathBtn.dataset.account;
    const path = findPathToAccount(currentRoot, acc);
    if (path) {
      const accountsInPath = path
        .filter(n => n.data?.name && n.data.name !== 'Flow' && (n.data.layer === undefined || n.data.layer > 0))
        .map(n => n.data.name);
      const isPoh = Boolean(d.data.hold_info);
      if (typeof globalThis.openLetterModal === 'function') {
        globalThis.openLetterModal(accountsInPath.join(', '), 'suspect', isPoh);
      }
    }
  });
}

function refreshBranchInfoRows(d, safeId) {
  // If phone or branch missing, fetch and update elements
  if (!d.data.ifsc || (branchPhoneCache.get(d.data.ifsc) && branchCache.get(d.data.ifsc) && branchCache.get(d.data.ifsc) !== 'Unknown')) {
    return;
  }
  const phoneEl = document.getElementById(`${safeId}-phone`);
  const branchEl = document.getElementById(`${safeId}`);
  if (branchEl) branchEl.innerHTML = `<span class="label">Branch:</span> <div class="spinner" style="display:inline-block; vertical-align:middle; width:12px; height:12px; margin-left:4px;"></div> Loading...`;
  if (phoneEl) phoneEl.innerHTML = `<span class="label">Branch Phone:</span> Loading...`;

  fetchBranchInfo(d.data.ifsc).then(info => {
    const phone = branchPhoneCache.get(d.data.ifsc) || info?.PHONE || info?.Phone || '';
    const branchName = branchCache.get(d.data.ifsc) || info?.BRANCH || info?.Branch || 'Unknown';
    if (phoneEl) phoneEl.innerHTML = `<span class="label">Branch Phone:</span> ${escapeHtml(phone || '—')}`;
    if (branchEl) branchEl.innerHTML = `<span class="label">Branch:</span> ${escapeHtml(branchName || 'Unknown')}`;
  }).catch(() => {
    if (branchEl) branchEl.innerHTML = `<span class="label">Branch:</span> Unknown (failed)`;
    if (phoneEl) phoneEl.innerHTML = `<span class="label">Branch Phone:</span> —`;
  });
}

function setKycInputsDisabled(disabled) {
  ['kycName', 'kycAadhar', 'kycMobile', 'kycAddress'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = disabled;
  });
  const saveKycBtn = document.getElementById('saveKycBtn');
  const editKycBtn = document.getElementById('editKycBtn');
  if (disabled) {
    if (saveKycBtn) saveKycBtn.style.display = "none";
    if (editKycBtn && !isViewer) editKycBtn.style.display = "block";
  } else {
    if (saveKycBtn) saveKycBtn.style.display = "block";
    if (editKycBtn) editKycBtn.style.display = "none";
  }
}

function submitKycForm(d, e) {
  if (isViewer) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  const txnId = document.getElementById('kycTxnId')?.value || '';
  const name = document.getElementById('kycName')?.value || '';
  const aadhar = document.getElementById('kycAadhar')?.value || '';
  const mobile = document.getElementById('kycMobile')?.value || '';
  const address = document.getElementById('kycAddress')?.value || '';

  fetch("/save_kyc", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      'X-CSRFToken': csrfToken
    },
    body: JSON.stringify({ txn_id: txnId, name, aadhar, mobile, address }),
  })
    .then((res) => res.json())
    .then((data) => {
      if (data.status === "success") {
        showToast("KYC saved successfully!", "success");
        d.data.kyc_name = name;
        d.data.kyc_aadhar = aadhar;
        d.data.kyc_mobile = mobile;
        d.data.kyc_address = address;
        // Disable inputs after saving and show Edit button
        setKycInputsDisabled(true);
      } else {
        showToast("Error saving KYC: " + data.message, "error");
      }
    });
}

function setupKycSection(d) {
  const kycSection = document.getElementById('kycDetailsSection');
  const kycTxnId = document.getElementById('kycTxnId');
  const kycName = document.getElementById('kycName');
  const kycAadhar = document.getElementById('kycAadhar');
  const kycMobile = document.getElementById('kycMobile');
  const kycAddress = document.getElementById('kycAddress');
  const editKycBtn = document.getElementById('editKycBtn');
  const kycForm = document.getElementById('kycForm');

  // Hide KYC section by default when new transaction is selected
  if (kycSection) {
    kycSection.style.display = "none";
  }

  // Update form values with current transaction data
  if (kycTxnId) kycTxnId.value = d.data.txid || '';
  if (kycName) kycName.value = d.data.kyc_name || '';
  if (kycAadhar) kycAadhar.value = d.data.kyc_aadhar || '';
  if (kycMobile) kycMobile.value = d.data.kyc_mobile || '';
  if (kycAddress) kycAddress.value = d.data.kyc_address || '';

  // Inputs start disabled; the Edit button re-enables them (viewers never can).
  setKycInputsDisabled(true);
  if (isViewer) {
    if (editKycBtn) editKycBtn.style.display = "none";
  } else if (editKycBtn) {
    editKycBtn.onclick = () => setKycInputsDisabled(false);
  }

  // Remove old submit listener and add one bound to this transaction
  if (kycForm) {
    kycForm.onsubmit = null;
    kycForm.addEventListener("submit", (e) => submitKycForm(d, e));
  }
}

function showDetailsForNode(d) {
  if (d.data.is_summary_node) {
    renderSummaryNodeDetails(d);
    return;
  }

  if (d.data.ifsc) {
    // Use a safe ID (replace non-alphanumeric characters)
    const safeId = `branch-${String(d.data.name || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const isRepeated = Array.isArray(d.data.transactions_from_parent) && d.data.transactions_from_parent.length > 1;

    detailsContent.innerHTML = buildNodeBaseHtml(d, safeId, isRepeated);
    wirePathLettersButton(d);
    refreshBranchInfoRows(d, safeId);
    setupKycSection(d);
  }

  detailsPanel.style.display = 'block';
  // NOTE: a trailing duplicate branch-refresh block was removed here — it referenced
  // `safeId` outside its declaring block (a guaranteed ReferenceError) and its work
  // is already done by refreshBranchInfoRows above.
}

// ——— Hold-panel + MRM (Fix: SonarCloud javascript:S2004/S3776) ———
// These were closures nested 5-6 function levels deep inside drawTree's 🔒 icon
// handler; hoisted to module scope with an explicit ctx {d, holdTxnId, mrmContainer}.

function buildHoldPanelHtml(d, victimAccNo, formSectionId, toggleBtnId) {
  let html = `<div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">`;
  html += `<strong style="margin:0;">Hold Transaction Details</strong>`;
  // small doc-style icon (from screenshot) to toggle the court/refund form
  html += `<button id="${toggleBtnId}" title="Show/Hide court & refund info" aria-label="Show or hide court and refund info" aria-expanded="false" style="background:#ede9fe; border:1px solid #c4b5fd; border-radius:8px; width:32px; height:32px; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; box-shadow: inset 0 0 0 1px #e5e7eb;">`;
  html += `<svg viewBox="0 0 32 40" width="18" height="22" aria-hidden="true" focusable="false">`;
  html += `<rect x="4" y="4" width="24" height="32" rx="2" ry="2" fill="#ede9fe" stroke="#c4b5fd" stroke-width="2"></rect>`;
  html += `<rect x="8" y="10" width="12" height="2" fill="#a78bfa"></rect>`;
  html += `<rect x="8" y="16" width="16" height="2" fill="#a78bfa"></rect>`;
  html += `<rect x="8" y="22" width="14" height="2" fill="#a78bfa"></rect>`;
  html += `<rect x="8" y="28" width="10" height="2" fill="#a78bfa"></rect>`;
  html += `</svg>`;
  html += `</button>`;
  html += `</div>`;
  html += `<strong>Layer:</strong> ${escapeHtml(d.data.layer - 2 || 'N/A')}<br>`;
  html += `<strong>Victim Acc No:</strong> ${escapeHtml(victimAccNo)}<br>`;
  html += `<strong>Put on hold Acc no:</strong> ${escapeHtml(d.data.name || 'N/A')}<br>`;
  html += `<strong>Put on hold by:</strong> ${escapeHtml(d.data.bank || 'N/A')}<br>`;
  html += `<strong>Put on hold Amount:</strong> ₹${escapeHtml(d.data.hold_info.amount)}<br>`;
  html += `<strong>Refund Status:</strong> ${escapeHtml(d.data.hold_info.refund_status || 'Not Refunded')}<br>`;
  if (d.data.hold_info.refund_amount != null && String(d.data.hold_info.refund_amount).trim() !== '') {
    html += `<strong>Refund Amount:</strong> ₹${escapeHtml(d.data.hold_info.refund_amount)}<br>`;
  }
  // Status of MRM (Money Restoration Module): the 7-stage sequential
  // workflow + audit timeline, loaded from the server. Hidden until the
  // doc icon is clicked. Replaces the old single court-date/refund form.
  html += `<div id="${formSectionId}" style="display:none; margin-top:12px; padding:10px 0; border-top:1px solid #e5e7eb;">`;
  html += `<div style="font-weight:700; margin-bottom:8px;">Status of MRM</div>`;
  html += `<div id="mrmContainer" style="font-size:13px;">Loading MRM status…</div>`;
  html += `</div>`;
  // Add PDF button
  html += `<br><button id="downloadHoldGraphPdfBtn" style="background:#10b981; color:white; border:none; padding:8px 16px; border-radius:4px; cursor:pointer;">🖨️ Download Fundtrail</button>`;
  return html;
}

function loadMrm(ctx) {
  if (!ctx.mrmContainer || !ctx.holdTxnId) {
    if (ctx.mrmContainer) ctx.mrmContainer.textContent = 'MRM is unavailable for this transaction.';
    return;
  }
  ctx.mrmContainer.innerHTML = '<div style="display:flex; align-items:center; gap:8px; padding:10px 0;"><div class="spinner"></div><span>Loading MRM status…</span></div>';
  fetch(`/mrm_timeline/${encodeURIComponent(ackNo)}/${encodeURIComponent(ctx.holdTxnId)}`)
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('MRM timeline request failed'))))
    .then(mrm => renderMrm(ctx, mrm))
    .catch(() => {
      ctx.mrmContainer.innerHTML = '<div style="color:var(--color-danger); font-weight:600; margin-bottom:8px;">Failed to load MRM status.</div><button id="mrmRetryBtn" class="btn btn-sm btn-secondary" style="width:100%;">Retry</button>';
      const retryBtn = document.getElementById('mrmRetryBtn');
      if (retryBtn) {
        retryBtn.onclick = (e) => {
          e.preventDefault();
          loadMrm(ctx);
        };
      }
    });
}

function buildMrmStepsHtml(mrm) {
  const steps = mrm.steps || [];
  let html = '<ol style="list-style:none; margin:0; padding:0;">';
  steps.forEach(s => {
    const isNext = s.index === mrm.next_step;
    const markInactive = isNext
      ? '<span style="color:#2563eb;">●</span>'
      : '<span style="color:#cbd5e1;">○</span>';
    const mark = s.done
      ? '<span style="color:#10b981; font-weight:700;">✓</span>'
      : markInactive;
    const color = (s.done || isNext) ? '#0f172a' : '#94a3b8';
    const meta = s.done
      ? `<div style="color:#6b7280; font-size:11.5px; margin-left:20px;">Completed: ${escapeHtml(s.date)}</div>`
      : '';
    html += `<li style="padding:5px 0; border-bottom:1px solid #f1f5f9;">
                <div style="display:flex; gap:8px; align-items:center;">${mark}
                  <span style="font-weight:${s.done ? 600 : 500}; color:${color};">${s.index}. ${escapeHtml(s.label)}</span></div>${meta}</li>`;
  });
  html += '</ol>';
  return html;
}

function buildMrmNextStepHtml(mrm) {
  if (!isViewer && mrm.next_step) {
    const isRefundStage = mrm.next_step === mrm.refund_step;
    let html = `<div style="margin-top:10px; padding-top:8px; border-top:1px dashed #e5e7eb;">`;
    html += `<label style="font-weight:600; display:block; margin-bottom:4px;">Next: ${escapeHtml(mrm.next_label)}</label>`;
    html += `<label style="font-size:11.5px; color:#6b7280;">Date of completion</label>`;
    html += `<input id="mrmStageDate" type="date" style="width:100%; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; margin-bottom:6px;">`;
    if (isRefundStage) {
      html += `<label style="font-size:11.5px; color:#6b7280;">Refund type</label>`;
      html += `<select id="mrmRefundType" style="width:100%; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; margin-bottom:6px;"><option value="FULL">Fully Refunded</option><option value="PARTIAL">Partially Refunded</option></select>`;
      html += `<label style="font-size:11.5px; color:#6b7280;">Amount refunded (₹)</label>`;
      html += `<input id="mrmRefundAmount" type="text" inputmode="decimal" placeholder="₹" style="width:100%; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; margin-bottom:6px;">`;
    }
    html += `<button id="mrmSaveBtn" type="button" style="width:100%; background:#2563eb; color:white; border:none; padding:9px 16px; border-radius:8px; cursor:pointer; font-weight:600;">Save Status</button>`;
    html += `</div>`;
    return html;
  }
  if (!mrm.next_step) {
    return `<div style="margin-top:10px; color:#10b981; font-weight:600;">✓ MRM workflow complete.</div>`;
  }
  return '';
}

function renderMrm(ctx, mrm) {
  let html = buildMrmStepsHtml(mrm);

  if (mrm.refund_type) {
    const label = mrm.refund_type === 'FULL' ? 'Fully Refunded' : 'Partially Refunded';
    html += `<div style="margin-top:8px; font-size:12.5px;"><b>Refund:</b> ${escapeHtml(label)} — ₹${Number(mrm.refund_amount || 0).toLocaleString('en-IN')}</div>`;
  }

  html += buildMrmNextStepHtml(mrm);

  if (Array.isArray(mrm.audit) && mrm.audit.length) {
    html += `<div style="margin-top:10px; padding-top:8px; border-top:1px solid #e5e7eb;"><div style="font-weight:600; margin-bottom:4px;">Audit trail</div>`;
    mrm.audit.forEach(a => {
      html += `<div style="font-size:11.5px; color:#475569; margin-bottom:3px;">${a.step}. ${escapeHtml(a.label)} — ${escapeHtml(a.date_completed)} · by ${escapeHtml(a.performed_by || '—')} <span style="color:#94a3b8;">(${escapeHtml(a.recorded_at)})</span></div>`;
    });
    html += `</div>`;
  }

  ctx.mrmContainer.innerHTML = html;
  const saveBtn = document.getElementById('mrmSaveBtn');
  if (saveBtn) saveBtn.onclick = () => saveMrm(ctx, mrm.next_step, mrm.next_step === mrm.refund_step);
}

function saveMrm(ctx, step, isRefundStage) {
  const dateEl = document.getElementById('mrmStageDate');
  const dateVal = dateEl ? dateEl.value : '';
  if (!dateVal) { showToast('Please enter the date of completion for this stage.', 'warning'); return; }
  const payload = { ack_no: ackNo, hold_txn_id: ctx.holdTxnId, step: step, date: dateVal };
  if (isRefundStage) {
    const typeEl = document.getElementById('mrmRefundType');
    const amtEl = document.getElementById('mrmRefundAmount');
    payload.refund_type = typeEl ? typeEl.value : '';
    const rawAmt = amtEl ? amtEl.value.replace(/[^\d.]/g, '') : '';
    if (!rawAmt) { showToast('Please enter the refunded amount.', 'warning'); return; }
    payload.refund_amount = Number(rawAmt);
  }
  fetch('/save_mrm_status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(payload),
  })
    .then(res => res.json().then(data => ({ ok: res.ok, data })))
    .then(({ ok, data }) => {
      if (!ok || data.status !== 'success') { showToast(data.message || 'Failed to save MRM status.', 'error'); return; }
      if (isRefundStage) {
        ctx.d.data.hold_info.refund_status = payload.refund_type === 'FULL' ? 'Refunded' : 'Partially Refunded';
        ctx.d.data.hold_info.refund_amount = payload.refund_amount;
      }
      renderMrm(ctx, data.mrm);
    })
    .catch(() => showToast('Failed to save MRM status.', 'error'));
}

function openHoldPanel(d) {
  // Get path from root to this hold node
  const path = [];
  let current = d;
  while (current) {
    path.unshift(current);
    current = current.parent;
  }

  // Victim AccNo is the first victim's account (depth 1)
  const victimAccNo = path[1] ? path[1].data.name || 'N/A' : 'N/A';

  const formSectionId = 'holdFormFields';
  const toggleBtnId = 'openHoldFormBtn';

  leftContent.innerHTML = buildHoldPanelHtml(d, victimAccNo, formSectionId, toggleBtnId);
  leftPanel.style.display = 'block';

  const formSection = document.getElementById(formSectionId);
  const toggleBtn = document.getElementById(toggleBtnId);
  const holdInfo = d.data.hold_info || {};
  const ctx = { d, holdTxnId: holdInfo.txn_id, mrmContainer: document.getElementById('mrmContainer') };

  // Doc icon toggles the MRM section; (re)load its state each time it opens.
  if (toggleBtn && formSection) {
    toggleBtn.onclick = () => {
      const isHidden = formSection.style.display === 'none' || formSection.style.display === '';
      formSection.style.display = isHidden ? 'block' : 'none';
      toggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      if (isHidden) loadMrm(ctx);
    };
  }

  // Attach click
  document.getElementById('downloadHoldGraphPdfBtn').onclick = () => {
    downloadHoldGraphPdf(path, ackNo);
  };
}

// ——— per-node renderers (Fix: SonarCloud javascript:S3776 — drawTree complexity 42) ———
// Each function below is a verbatim slice of the old nodes.each() body.

function paintNodeRect(n, boxWidth, boxHeight) {
  n.append('rect')
    .attr('x', -boxWidth / 2)
    .attr('y', -boxHeight / 2)
    .attr('width', boxWidth)
    .attr('height', boxHeight)
    .attr('rx', 14)
    .attr('fill', d => {
      if (d.data.is_summary_node) return 'var(--bg,#f1f5f9)';
      // Mule/intermediary accounts that recur in the trail are marked purple so
      // the IO can spot reuse at a glance (see computeRepeatedAccounts).
      const acct = d.data?.name ? String(d.data.name).trim() : '';
      if (acct && repeatedAccounts.has(acct)) return 'var(--graph-layer-repeated)';
      const isLeafNode = !d.children && !d._children;
      if (isLeafNode && !d.burst) return 'var(--graph-layer-leaf)';
      if (d.data.layer === 1) return 'var(--graph-layer-1)';
      if (d.data.layer === 2) return 'var(--graph-layer-2)';
      return 'var(--graph-layer-other)';
    })
    .attr('stroke', d => {
      if (d.data.is_summary_node) return 'var(--border,#cbd5e1)';
      return d.data.hold_info ? 'var(--graph-layer-hold-stroke)' : 'var(--graph-node-stroke)';
    })
    .attr('stroke-width', d => {
      if (d.data.is_summary_node) return 2;
      return d.data.hold_info ? 3 : 1.5;
    })
    .attr('stroke-dasharray', d => {
      if (d.data.is_summary_node) return '5,5';
      return null;
    })
    .style('filter', d => {
      if (d.data.is_summary_node) return 'drop-shadow(2px 2px 4px rgba(0,0,0,0.08))';
      return d.data.hold_info
        ? 'drop-shadow(0 0 8px rgba(220, 38, 38, 0.7))'
        : 'drop-shadow(2px 2px 6px rgba(0,0,0,0.15))';
    });
}

// Long bank names overflow the 360px box cap — wrap onto a second tspan line
// (max 2 lines, ellipsis beyond, full value in a <title> tooltip). Returns the
// number of lines used so callers can shift the labels that follow.
function appendWrappedLine(n, y, fill, prefix, value, maxChars) {
  const full = `${prefix}${value}`;
  const t = n.append('text')
    .attr('x', 0).attr('y', y)
    .attr('text-anchor', 'middle')
    .style('font-size', '12px')
    .style('fill', fill);
  if (full.length <= maxChars) {
    t.text(full);
    return 1;
  }
  let cut = full.lastIndexOf(' ', maxChars);
  if (cut < 10) cut = maxChars;
  const line1 = full.slice(0, cut);
  let line2 = full.slice(cut).trim();
  if (line2.length > maxChars) line2 = line2.slice(0, maxChars - 1) + '…';
  t.append('tspan').attr('x', 0).text(line1);
  t.append('tspan').attr('x', 0).attr('dy', 15).text(line2);
  t.append('title').text(full);
  return 2;
}

function renderRootLabels(n) {
  n.append('text').attr('x', 0).attr('y', -10).attr('text-anchor', 'middle')
    .style('font-size', '13px').style('font-weight', 'bold').style('fill', 'var(--graph-node-text)')
    .text('Acknowledgement No');
  n.append('text').attr('x', 0).attr('y', 10).attr('text-anchor', 'middle')
    .style('font-size', '13px').style('fill', 'var(--graph-node-text)').text(ackNo);
}

function renderVictimLabels(n, d, victimNo) {
  n.append('text').attr('x', 0).attr('y', -14).attr('text-anchor', 'middle')
    .style('font-size', '13px').style('font-weight', 'bold').style('fill', 'var(--graph-node-text)')
    .text(`Victim Account No: ${victimNo}`);
  n.append('text').attr('x', 0).attr('y', 6).attr('text-anchor', 'middle')
    .style('font-size', '12px').style('fill', 'var(--graph-node-text)')
    .text(`Acc No: ${d.data.name || 'N/A'}`);
  const bankName = d.data.action || d.data.bank || 'Unknown Bank';

  appendWrappedLine(n, 24, 'var(--graph-node-text-darker)', 'Bank: ', bankName, 40);
}

function renderSummaryLabels(n, d) {
  n.append("text")
    .attr("x", 0)
    .attr("y", -20)
    .attr("text-anchor", "middle")
    .style("font-size", "22px")
    .style("font-weight", "bold")
    .style("fill", "var(--text-secondary,#475569)")
    .text(`+${d.data.other_txns_count}`);

  n.append("text")
    .attr("x", 0)
    .attr("y", 5)
    .attr("text-anchor", "middle")
    .style("font-size", "12px")
    .style("font-weight", "600")
    .style("fill", "var(--text-secondary,#475569)")
    .text("Successful Transfers");

  n.append("text")
    .attr("x", 0)
    .attr("y", 25)
    .attr("text-anchor", "middle")
    .style("font-size", "11px")
    .style("font-style", "italic")
    .style("fill", "var(--text-secondary,#64748b)")
    .text("(No Hold - Click to list)");
}

function renderBeneficiaryLabels(n, d) {
  const isRepeated = d.data.transactions_from_parent &&
    d.data.transactions_from_parent.length > 1;

  // ✅ Remove old amount before adding new
  n.selectAll(".amt-text").remove();

  // Acc No
  n.append("text")
    .attr("x", 0)
    .attr("y", -30)
    .attr("text-anchor", "middle")
    .style("font-size", "13px")
    .style("font-weight", "bold")
    .style("fill", "var(--graph-node-text)")
    .text(`Acc No: ${d.data.name ?? "Acc ?"}`);

  // Bank Name — may wrap to 2 lines; everything below shifts down with it
  let dy = 0;
  if (d.data.bank) {
    const bankLines = appendWrappedLine(n, -10, 'var(--graph-node-text)', 'Bank: ', d.data.bank, 40);
    dy = bankLines === 2 ? 15 : 0;
  }
  if (dy) {
    // grow the (already painted) 140px rect so the shifted lines stay inside
    const h = 140 + dy * 2;
    n.select('rect').attr('height', h).attr('y', -h / 2);
  }

  n.append('text')
    .attr('x', 0).attr('y', 5 + dy)
    .attr('text-anchor', 'middle')
    .style('font-size', '12px')
    .style('fill', 'var(--graph-node-text-darker)')
    .text(`IFSC Code: ${d.data.ifsc}`);

  const cachedBranch = d.data.branch || branchCache.get(d.data.ifsc);
  // Fix: SonarCloud javascript:S6644/S3358 — || default instead of nested ternary
  const branchLabel = cachedBranch || (d.data.ifsc ? 'Loading...' : 'Unknown');
  const branchText = n.append("text")
    .attr("x", 0)
    .attr("y", 22 + dy)
    .attr("text-anchor", "middle")
    .attr("class", "branch-text")
    .style("font-size", "12px")
    .style("fill", "var(--graph-node-text-darker)")
    .text(`Branch: ${branchLabel}`);

  // If branch is not available yet, fetch it and update the text element
  if (d.data.ifsc && (!d.data.branch || !branchCache.get(d.data.ifsc) || branchCache.get(d.data.ifsc) === 'Unknown')) {
    fetchBranchInfo(d.data.ifsc).then(branchData => {
      const branchName = branchCache.get(d.data.ifsc) || branchData?.BRANCH || 'Unknown';
      d.data.branch = branchName;
      // Update the specific text element
      branchText.text(`Branch: ${branchName}`);
    }).catch(() => {
      branchText.text('Branch: Unknown (failed)');
    });
  }

  const amount = Number(d.data.amt || 0).toLocaleString('en-IN');

  if (!isRepeated) {
    n.append("text")
      .attr("class", "amt-text")
      .attr("x", 0)
      .attr("y", 38 + dy)
      .attr("text-anchor", "middle")
      .style("font-size", "12px")
      .style("fill", "var(--graph-node-text)")
      .text(`Amt: ₹${amount}`);
  }

  // For Put-on-Hold accounts, show the refund status as plain text inside the box
  // (single neutral colour — no colour-coding) so the IO sees it without drilling in.
  if (d.data.hold_info) {
    n.append("text")
      .attr("class", "refund-text")
      .attr("x", 0)
      .attr("y", 54 + dy)
      .attr("text-anchor", "middle")
      .style("font-size", "11px")
      .style("font-weight", "700")
      .style("fill", "var(--graph-node-text-darker)")
      .text(`Refund: ${d.data.hold_info.refund_status || 'Not Refunded'}`);
  }
}

// Adjust box width and text sizing to prevent overflow
function fitNodeBox(n) {
  try {
    const padding = 24;
    let maxTextWidth = 0;
    n.selectAll('text').each(function () {
      const bbox = this.getBBox();
      if (bbox && bbox.width > maxTextWidth) maxTextWidth = bbox.width;
    });
    const currentRect = n.select('rect');
    const adjustedWidth = Math.max(250, Math.min(maxTextWidth + padding, 360));
    currentRect.attr('x', -adjustedWidth / 2).attr('width', adjustedWidth);

    // Reduce font-size for any line still exceeding the box
    n.selectAll('text').each(function () {
      const el = d3.select(this);
      const w = this.getBBox().width;
      const limit = adjustedWidth - padding;
      if (w > limit) {
        const fs = Number.parseFloat(el.style('font-size')) || 12;
        const ratio = Math.max(0.75, Math.min(1, limit / w));
        const newFs = Math.max(10, Math.floor(fs * ratio));
        el.style('font-size', `${newFs}px`);
      }
    });

    // Final fit: hard-clamp ANY single-line text still wider than the box
    // (was branch-text only). Multi-tspan (wrapped) texts are skipped —
    // textLength across tspans breaks their per-line layout.
    n.selectAll('text').each(function () {
      if (this.querySelector('tspan')) return;
      const w = this.getBBox().width;
      const limit = adjustedWidth - padding;
      if (w > limit) {
        d3.select(this).attr('lengthAdjust', 'spacingAndGlyphs').attr('textLength', limit);
      }
    });
  } catch (e) {
    // Fix: SonarCloud javascript:S2486 — sizing is cosmetic; log instead of swallowing
    console.debug('node label sizing skipped:', e);
  }
}

// Node single/double-click and keyboard activation (space toggles, Enter opens details)
function wireNodeActivation(n, d) {
  let clickTimer;
  n.on('click', function (event) {
    if (event.target.classList.contains('icon')) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      if (d.burst) {
        showBurstHoldPopup(d);
      } else {
        toggleCollapse(d);
        drawTree(currentRoot);
      }
    }, 250);
  }).on('dblclick', (event) => {
    event.stopPropagation();
    clearTimeout(clickTimer);
    showDetailsForNode(d);
  }).on('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (event.key === ' ') {
        if (d.burst) {
          showBurstHoldPopup(d);
        } else {
          toggleCollapse(d);
          drawTree(currentRoot);
        }
      } else if (event.key === 'Enter') {
        showDetailsForNode(d);
      }
    }
  });
}

function drawTree(root) {
  if (!root?.children || root.children.length === 0) return;
  g.selectAll('*').remove();
  const layerHeight = 150;
  const maxLayer = d3.max(root.descendants(), d => d?.data?.layer || 1) || 1;
  const requiredHeight = (maxLayer * layerHeight) + 200;
  svg.attr('height', Math.max(height, requiredHeight));
  try {
    root.each(d => {
      if (!d?.data?.layer) return;
      d.y = (d.data.layer - 1) * layerHeight;
    });
    const treeLayout = d3.tree().nodeSize([300, 200]);
    treeLayout(root);
  } catch (error) {
    console.error('Error in drawTree:', error);
    const chartEl = document.getElementById('chart');
    if (chartEl) {
      chartEl.innerHTML = '<div style="text-align:center; padding:50px; font-size:18px; color:#666;">Error rendering graph. Please check the data.</div>';
    }
    return;
  }

  g.selectAll('.link')
    .data(root.links())
    .join('path')
    .attr('class', 'link')
    .attr('d', d3.linkVertical().x(d => d.x).y(d => d.y))
    .attr('stroke', 'var(--graph-link-stroke)')
    .attr('stroke-width', 1.5)
    .attr('fill', 'none');

  const nodes = g.selectAll('.node')
    .data(root.descendants())
    .join('g')
    .attr('class', 'node')
    .attr('transform', d => `translate(${d.x},${d.y})`)
    .attr('tabindex', '0')
    .attr('role', 'button')
    .attr('aria-label', d => {
      if (d.depth === 0) return `Acknowledgement Number ${ackNo}`;
      if (d.depth === 1) return `Victim account number ${d.data.name || 'N/A'}`;
      const disputStr = d.data.disputed ? `, Disputed Amount: ₹${Number(d.data.disputed).toLocaleString('en-IN')}` : '';
      return `Layer ${d.data.layer - 2} Beneficiary Account ${d.data.name || 'N/A'}, Bank: ${d.data.bank || 'Unknown'}, Amount: ₹${Number(d.data.amt || 0).toLocaleString('en-IN')}${disputStr}`;
    });

  let victimCounter = 1;
  nodes.each(function (d) {
    const n = d3.select(this);
    if (!d?.data?.layer) return;
    const boxHeight = 140;

    paintNodeRect(n, 250, boxHeight);
    n.selectAll('text').remove();

    if (d.depth === 0) renderRootLabels(n);
    if (d.depth === 1) renderVictimLabels(n, d, victimCounter++);
    if (d.data.layer > 2) {
      if (d.data.is_summary_node) {
        renderSummaryLabels(n, d);
      } else {
        renderBeneficiaryLabels(n, d);
      }
    }

    fitNodeBox(n);

    const iconData = [];

    if (d.data.atm_info) {
      iconData.push({
        emoji: '💳', onClick: () => {
          leftContent.innerHTML =
            `<strong>ATM Withdrawal</strong><br>` +
            `Account: ${escapeHtml(d.data.name)}<br>` +
            `ATM ID: ${escapeHtml(d.data.atm_info.atm_id)}<br>` +
            (d.data.atm_info.location ? `ATM Location: ${escapeHtml(d.data.atm_info.location)}<br>` : '') +
            `Amount: ₹${escapeHtml(d.data.atm_info.amount)}<br>` +
            `Date: ${escapeHtml(d.data.atm_info.date)}`;
          leftPanel.style.display = 'block';
        }
      });
    }

    // 💥: Burst transaction node (20+ children)
    const totalChildren = d.burst_total_count || (d.children?.length || 0) + (d._children?.length || 0);
    console.log("Node:", d.data.name, "burst:", d.burst, "total_count:", d.burst_total_count, "children:", d.children?.length, "_children:", d._children?.length, "computed_total:", totalChildren);

    if (d.burst || totalChildren >= 20) {
      if (!d.burst) {
        d.burst = true;
        d.burst_total_count = totalChildren;
      }
      iconData.push({
        emoji: '💥',
        onClick: () => {
          leftContent.innerHTML = `
           <strong>Burst Transaction Details</strong><br><br>
           This node has ${escapeHtml(totalChildren)} child transactions.<br><br>
           To avoid graph clutter:<br>
           - Only nodes <strong>put on hold</strong> are expanded on the graph.<br>
           - The other successful transfers are grouped in the summary node.
         `;
          leftPanel.style.display = 'block';
        }
      });
    }

    if (d.data.hold_info) {
      iconData.push({ emoji: '🔒', onClick: () => openHoldPanel(d) });
    }

    if (d.data.cheque_info) {
      iconData.push({
        emoji: '🎫', onClick: () => {
          leftContent.innerHTML =
            `<strong>Cheque Withdrawal</strong><br>` +
            `Account: ${escapeHtml(d.data.name)}<br>` +
            `Cheque No: ${escapeHtml(d.data.cheque_info.cheque_no)}<br>` +
            `Amount: ₹${escapeHtml(d.data.cheque_info.amount)}<br>` +
            `IFSC: ${escapeHtml(d.data.cheque_info.ifsc)}<br>` +
            `Date: ${escapeHtml(d.data.cheque_info.date)}`;
          leftPanel.style.display = 'block';
        }
      });
    }

    if (d.data.incomingFrom && d.data.incomingFrom.length > 1) {
      iconData.push({
        emoji: '📥',
        onClick: () => {
          const incoming = d.data.incomingFrom;
          let html = `<strong>Received from ${escapeHtml(incoming.length)} Accounts</strong><br><br>`;
          html += incoming.map(item =>
            `<div class="detail-row">
              <b>From:</b> ${escapeHtml(item.from || '—')}<br>
              <b>Amt:</b> ₹${escapeHtml(item.amount || '0.0')}<br>
              <b>Date:</b> ${escapeHtml(item.date || '—')}<br>
            </div><hr>`
          ).join('');
          leftContent.innerHTML = html;
          leftPanel.style.display = 'block';
        }
      });
    }

    // 🌀 Handle repeated transactions between parent-child nodes
    // ✅ Only calculate and show total amount if there are multiple transactions
    if (d.data.transactions_from_parent && d.data.transactions_from_parent.length > 1) {
      const txns = d.data.transactions_from_parent;
      const totalAmount = getTotalRepeatedAmount(txns);

      // Remove previous amount display if exists
      n.selectAll(".node-amount").remove();

      // 💰 Show transaction amount (existing line)
      n.append("text")
        .attr("class", "node-amount current")
        .attr("x", 0)
        .attr("y", 42) // Adjust vertical position as needed
        .attr("text-anchor", "middle")
        .style("font-size", "13px")
        .style("fill", "var(--graph-node-text-darker)")
        .text(`Total amt  ₹${totalAmount.toLocaleString('en-IN')}`);
      // 🔁 Add repeated icon
      iconData.push({
        emoji: "🔁",
        onClick: () => {
          let txnHTML = `
        <strong>${escapeHtml(txns.length)} Transactions between nodes</strong><br>
        <b>Total Amount:</b> ₹${escapeHtml(totalAmount.toLocaleString('en-IN'))}<br><br>
      `;
          txnHTML += txns.map(txn => `
        <div class="detail-row">
          <b>Txn ID:</b> ${escapeHtml(txn.txn_id)}<br>
          <b>Amount:</b> ₹${escapeHtml(txn.amount)}<br>
          <b>Date:</b> ${escapeHtml(txn.date)}<br>
        </div><hr>
      `).join("");
          leftContent.innerHTML = txnHTML;
          leftPanel.style.display = "block";
        }
      });
    }

    // === Icon placement logic ===
    const spacing = 32;
    const startX = -(spacing * (iconData.length - 1)) / 2;
    // read back the rect height — a wrapped bank name may have grown the box
    const rectH = Number(n.select('rect').attr('height')) || boxHeight;
    const iconY = rectH / 2 + 10;

    iconData.forEach((icon, i) => {
      const x = startX + i * spacing;
      addIcon(n, x, iconY, icon.emoji, icon.onClick);
    });

    wireNodeActivation(n, d);
  });

  // ✅ Center the tree only on the first draw
  if (isFirstDraw) {
    const initialScale = 1;
    const centerX = (width / 2) - root.x;
    const centerY = 80;

    svg.transition().duration(750).call(
      d3.zoom().on('zoom', e => g.attr('transform', e.transform))
        .transform,
      d3.zoomIdentity.translate(centerX, centerY).scale(initialScale)
    );

    isFirstDraw = false;
  }
}
function addIcon(container, x, y, emoji, onClick) {
  container.append('circle')
    .attr('cx', x).attr('cy', y).attr('r', 14)
    .attr('fill', '#ffffffcc').attr('stroke', '#1e293b').attr('stroke-width', 1);
  container.append('text')
    .attr('x', x).attr('y', y + 5).attr('text-anchor', 'middle')
    .attr('class', 'icon')
    .style('font-size', '18px').style('cursor', 'pointer').style('fill', '#000')
    .text(emoji).on('click', onClick);
}

function downloadHoldGraphPdf(path, ackNo) {
  // Exclude the root 'Flow' node from the path
  path = path.slice(1);

  // Prepare data for backend
  const nodes = path.map((node, index) => {
    const d = node.data;
    const isLast = index === path.length - 1;

    // Determine Bank Name logic
    let bankName;
    if (index === 0) {
      bankName = d.action || d.bank || 'Unknown Bank';
    } else {
      bankName = d.bank || "Unknown Bank";
    }

    // Extract Hold Amount for the last node
    let holdAmount = null;
    if (isLast && d.hold_info?.amount) {
      holdAmount = d.hold_info.amount;
    }

    return {
      layer: d.layer || (index + 1).toString(),
      account_number: d.name || "N/A",
      bank: bankName,
      branch: d.branch || branchCache.get(d.ifsc) || "Unknown",
      ifsc: d.ifsc || "N/A",
      txn_id: d.txid || d.txn_id || "N/A",
      amount: d.amt || "0.0",
      disputed_amount: d.disputed || "0.0",
      hold_amount: holdAmount
    };
  });

  const payload = {
    ack_no: ackNo,
    nodes: nodes
  };

  // Send to backend
  // Always send the CSRF token (fall back to the hidden form field if the global is unset).
  const _csrf = (typeof csrfToken !== 'undefined' && csrfToken)
    ? csrfToken
    : (document.querySelector('input[name="csrf_token"]')?.value || '');
  const headers = {
    'Content-Type': 'application/json',
    'X-CSRFToken': _csrf
  };

  const _pdfName = `FundTrail_${ackNo}.pdf`;
  const _toast = progressToast(_pdfName); // honest download progress (graph-helpers.js)
  fetch('/download_fundtrail_pdf', {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(payload)
  })
    .then(response => {
      if (!response.ok) {
        throw new Error("Network response was not ok");
      }
      return readBlobWithProgress(response, _toast.update);
    })
    .then(blob => saveBlobCompat(blob, _pdfName)) // Fix: Issue 6 — native Save-As in exe
    .then(() => _toast.done())
    .catch(error => {
      console.error('Error generating PDF via backend:', error);
      _toast.fail('Failed to generate PDF.', () => downloadHoldGraphPdf(path, ackNo));
    });
}
