/* Upload queue (index page): drag feedback, honest per-file progress (bytes %,
   speed, ETA via XHR upload events), inline retry that reuses the in-memory File,
   rich per-file result cards, and independent lanes processed sequentially
   (SQLite + pandas parse serialize server-side anyway; "Queued" lanes keep the
   UI independent). The native form POST remains the no-JS fallback. */
(function () {
  'use strict';

  var dz = document.getElementById('dropzone');
  var input = document.getElementById('fileInput');
  var list = document.getElementById('fileList');
  var btn = document.getElementById('uploadBtn');
  var form = document.getElementById('uploadForm');
  var progress = document.getElementById('uploadProgress');
  if (!dz || !input || !form || !list || !btn) return;

  // JS is active: the queue owns submission, so native validation must not
  // block on the (cleared) hidden input. Markup keeps `required` for no-JS.
  input.removeAttribute('required');
  if (progress) progress.hidden = true; // superseded by per-lane bars
  list.setAttribute('aria-live', 'polite');

  var items = []; // {file, status, forceReplace, els:{li,bar,badge,meta,actions,result}}
  var dzHeadline = dz.querySelector('.font-semibold');
  var dzHeadlineText = dzHeadline ? dzHeadline.textContent : '';

  function fmtMB(bytes) { return (bytes / 1048576).toFixed(2) + ' MB'; }
  function fmtSpeed(bps) {
    if (!bps || !isFinite(bps)) return '';
    return bps >= 1048576 ? (bps / 1048576).toFixed(1) + ' MB/s' : Math.max(1, Math.round(bps / 1024)) + ' KB/s';
  }
  function fmtEta(sec) {
    if (!isFinite(sec) || sec < 0) return '';
    if (sec < 60) return Math.ceil(sec) + 's left';
    return Math.floor(sec / 60) + 'm ' + Math.ceil(sec % 60) + 's left';
  }

  function setBadge(item, cls, text) {
    item.els.badge.className = 'badge ' + cls;
    item.els.badge.textContent = text;
  }

  function makeLane(file) {
    var li = document.createElement('li');
    li.className = 'upload-lane';

    var head = document.createElement('div');
    head.className = 'lane-head';
    var name = document.createElement('span');
    name.className = 'lane-name';
    name.textContent = file.name;
    var size = document.createElement('span');
    size.className = 'lane-size';
    size.textContent = fmtMB(file.size);
    var badge = document.createElement('span');
    badge.className = 'badge badge-neutral';
    badge.textContent = 'Ready';
    head.appendChild(name); head.appendChild(size); head.appendChild(badge);

    var barWrap = document.createElement('span');
    barWrap.className = 'progress-bar';
    var bar = document.createElement('span');
    bar.style.width = '0%';
    barWrap.appendChild(bar);

    var meta = document.createElement('div');
    meta.className = 'lane-meta';
    var actions = document.createElement('div');
    actions.className = 'lane-actions';
    var result = document.createElement('div');
    result.className = 'lane-result';
    result.hidden = true;

    li.appendChild(head); li.appendChild(barWrap); li.appendChild(meta);
    li.appendChild(actions); li.appendChild(result);
    list.appendChild(li);
    return { li: li, bar: bar, badge: badge, meta: meta, actions: actions, result: result };
  }

  function addFiles(fileListLike) {
    Array.prototype.forEach.call(fileListLike, function (f) {
      var dup = items.some(function (it) {
        return it.file.name === f.name && it.file.size === f.size && it.file.lastModified === f.lastModified;
      });
      if (dup) return;
      items.push({ file: f, status: 'ready', forceReplace: false, els: makeLane(f) });
    });
    input.value = ''; // picker only; Files live in `items` (retry never reselects)
    syncButton();
  }

  function counts() {
    var c = { ready: 0, queued: 0, uploading: 0, processing: 0, done: 0, failed: 0, conflict: 0 };
    items.forEach(function (it) { c[it.status] = (c[it.status] || 0) + 1; });
    return c;
  }

  function syncButton() {
    var c = counts();
    var pending = c.ready + c.queued + c.uploading + c.processing;
    if (!items.length) { btn.disabled = true; btn.textContent = 'Upload'; return; }
    if (pending) {
      btn.disabled = c.ready === 0; // disabled while the queue is running
      btn.textContent = c.ready === items.length
        ? (items.length > 1 ? 'Upload ' + items.length + ' files' : 'Upload')
        : 'Uploading… (' + (c.done + c.failed + c.conflict) + '/' + items.length + ')';
      return;
    }
    btn.disabled = false;
    btn.textContent = (c.failed + c.conflict)
      ? (c.failed + c.conflict) + ' file(s) need attention — Refresh when done'
      : 'Done — Refresh page';
    btn.dataset.finished = '1';
  }

  function laneFail(item, message, retryable) {
    item.status = 'failed';
    setBadge(item, 'badge-flagged', 'Failed');
    item.els.meta.textContent = message;
    item.els.actions.innerHTML = '';
    if (retryable) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-secondary btn-sm';
      b.textContent = 'Retry';
      b.addEventListener('click', function () {
        item.els.actions.innerHTML = '';
        item.els.meta.textContent = '';
        item.els.bar.style.width = '0%';
        item.status = 'queued';
        setBadge(item, 'badge-neutral', 'Queued');
        syncButton();
        pump();
      });
      item.els.actions.appendChild(b);
    }
    syncButton();
    pump();
  }

  function laneConflict(item, body) {
    item.status = 'conflict';
    setBadge(item, 'badge-flagged', 'Exists');
    var ackNo = (body && body.ack) || '';
    item.els.meta.textContent = ackNo
      ? 'This ACK (' + ackNo + ') already has data.'
      : 'This ACK already has data.';
    item.els.actions.innerHTML = '';
    if (body && body.replaceable) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-danger btn-sm';
      b.textContent = 'Replace existing & re-upload';
      b.addEventListener('click', function () {
        var q = 'This will permanently delete all existing transaction data for ACK '
                + (ackNo || 'this case') + ' and replace it with the new file. Are you sure?';
        if (!globalThis.confirm(q)) return;
        item.forceReplace = true;
        item.els.actions.innerHTML = '';
        item.els.meta.textContent = '';
        item.els.bar.style.width = '0%';
        item.status = 'queued';
        setBadge(item, 'badge-neutral', 'Queued');
        syncButton();
        pump();
      });
      item.els.actions.appendChild(b);
    }
    syncButton();
    pump();
  }

  function laneDone(item, body) {
    item.status = 'done';
    setBadge(item, 'badge-closed', 'Uploaded');
    item.els.bar.style.width = '100%';
    item.els.meta.textContent = '';
    var r = item.els.result;
    r.innerHTML = '';
    var line1 = document.createElement('div');
    line1.className = 'font-semibold';
    var acks = (body && body.acks) || [];
    line1.textContent = acks.length ? ('ACK' + (acks.length > 1 ? 's' : '') + ': ' + acks.join(', ')) : 'Uploaded';
    var line2 = document.createElement('div');
    if (body && typeof body.rows_saved !== 'undefined') {
      line2.textContent = 'Saved ' + body.rows_saved + ' of ' + body.rows_total + ' rows'
        + (body.rows_skipped ? ' — skipped ' + body.rows_skipped + ' (see log)' : '');
    } else {
      line2.textContent = (body && body.message) || 'Data saved successfully.';
    }
    r.appendChild(line1); r.appendChild(line2);
    r.hidden = false;
    syncButton();
    pump();
  }

  function handleResponse(item, xhr) {
    var body = null;
    try { body = JSON.parse(xhr.responseText); } catch (e) { /* non-JSON (413 text etc.) */ }
    if (xhr.status === 200 && body && body.ok) { laneDone(item, body); return; }
    if (xhr.status === 409) { laneConflict(item, body); return; }
    if (xhr.status === 413) { laneFail(item, 'File exceeds the 50 MB upload limit.', false); return; }
    laneFail(item, (body && body.message) || ('Upload failed (HTTP ' + xhr.status + ').'), true);
  }

  function uploadOne(item) {
    item.status = 'uploading';
    setBadge(item, 'badge-progress', 'Uploading');
    syncButton();

    var fd = new FormData();
    fd.append('csrf_token', form.querySelector('input[name="csrf_token"]').value);
    fd.append('excel_file', item.file);
    if (item.forceReplace) fd.append('force', 'replace');

    var xhr = new XMLHttpRequest();
    var lastT = Date.now();
    var lastLoaded = 0;
    var ema = 0;

    xhr.open('POST', form.getAttribute('action'), true);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

    xhr.upload.onprogress = function (e) {
      if (!e.lengthComputable) return;
      var now = Date.now();
      var dt = (now - lastT) / 1000;
      if (dt > 0.05) {
        var inst = (e.loaded - lastLoaded) / dt;
        ema = ema ? ema * 0.7 + inst * 0.3 : inst;
        lastT = now; lastLoaded = e.loaded;
      }
      var pct = Math.min(100, Math.round(e.loaded / e.total * 100));
      item.els.bar.style.width = pct + '%';
      var bits = [pct + '%'];
      var sp = fmtSpeed(ema);
      if (sp) bits.push(sp);
      if (ema > 0 && e.loaded < e.total) bits.push(fmtEta((e.total - e.loaded) / ema));
      item.els.meta.textContent = bits.join(' • ');
    };
    // Bytes are on the server; pandas parsing happens now. Without this state the
    // 100% bar would sit there looking stuck (dishonest).
    xhr.upload.onload = function () {
      item.status = 'processing';
      setBadge(item, 'badge-progress', 'Processing…');
      item.els.bar.style.width = '100%';
      item.els.meta.textContent = 'Server is reading the workbook…';
    };
    xhr.onload = function () { handleResponse(item, xhr); };
    xhr.onerror = function () { laneFail(item, 'Network error — connection lost. Your file is still selected: just Retry.', true); };
    xhr.ontimeout = function () { laneFail(item, 'Upload timed out. Retry when the connection is stable.', true); };
    xhr.send(fd);
  }

  // Sequential pump: one active upload; queued lanes wait independently.
  function pump() {
    var busy = items.some(function (it) { return it.status === 'uploading' || it.status === 'processing'; });
    if (busy) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].status === 'queued') { uploadOne(items[i]); return; }
    }
  }

  // ── Dropzone wiring ───────────────────────────────────────────
  dz.addEventListener('click', function () { input.click(); });
  dz.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  input.addEventListener('change', function () { addFiles(input.files); });

  ['dragover', 'dragenter'].forEach(function (evt) {
    dz.addEventListener(evt, function (e) {
      e.preventDefault();
      dz.classList.add('dragover');
      // Drag feedback: the zone answers back. Browsers expose item COUNT (not
      // names) before drop, so promise exactly what we know.
      if (dzHeadline && e.dataTransfer) {
        var n = (e.dataTransfer.items && e.dataTransfer.items.length) || 0;
        dzHeadline.textContent = n ? ('Release to upload ' + n + ' file' + (n > 1 ? 's' : '')) : 'Release to upload';
      }
    });
  });
  ['dragleave', 'drop'].forEach(function (evt) {
    dz.addEventListener(evt, function (e) {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (dzHeadline) dzHeadline.textContent = dzHeadlineText;
    });
  });
  dz.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });

  // ── Submit = run the queue (or refresh once finished) ─────────
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (btn.dataset.finished === '1') { globalThis.location.reload(); return; }
    var started = false;
    items.forEach(function (it) {
      if (it.status === 'ready') { it.status = 'queued'; setBadge(it, 'badge-neutral', 'Queued'); started = true; }
    });
    if (!started) return;
    syncButton();
    pump();
  });
})();
