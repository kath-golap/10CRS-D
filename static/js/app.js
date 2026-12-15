var ACTIVE_TAB_KEY = '10crsd_active_tab';
var VALID_TABS = ['merge', 'dl', 'lm', 'cv', 'hls', 'ytdlp'];

function switchTab(tab, skipSave) {
  if (VALID_TABS.indexOf(tab) === -1) tab = 'merge';
  closeAllCustomSelects();
  VALID_TABS.forEach(function(id) {
    document.getElementById('panel-' + id).style.display = (tab === id) ? 'block' : 'none';
    document.getElementById('tab-' + id + '-btn').classList.toggle('active', tab === id);
  });
  if (!skipSave) {
    try { localStorage.setItem(ACTIVE_TAB_KEY, tab); } catch (e) {}
  }
}

async function pasteToInput(inputId, onUpdate, btn) {
  var inp = document.getElementById(inputId);
  if (!inp) return;
  try {
    var text = await navigator.clipboard.readText();
    if (!text || !text.trim()) { inp.focus(); return; }
    inp.value = text.trim();
    if (typeof onUpdate === 'function') onUpdate();
    if (btn) {
      var orig = btn.dataset.origHtml || btn.innerHTML;
      btn.dataset.origHtml = orig;
      btn.classList.add('is-ok');
      btn.innerHTML = '<i class="ti ti-check"></i> Pasted';
      clearTimeout(btn._okTimer);
      btn._okTimer = setTimeout(function() {
        btn.classList.remove('is-ok');
        btn.innerHTML = orig;
      }, 900);
    }
  } catch (e) {
    inp.focus();
  }
}

// ─── Custom Dropdown Menus ──────────────────────────────────────────

var customSelects = {};

function closeAllCustomSelects(exceptId) {
  Object.keys(customSelects).forEach(function(id) {
    if (id !== exceptId && customSelects[id].open) {
      customSelects[id].setOpen(false);
    }
  });
}

function syncCustomSelect(selectId) {
  if (customSelects[selectId]) customSelects[selectId].render();
}

function initCustomSelect(selectId, variant) {
  var sel = document.getElementById(selectId);
  if (!sel || customSelects[selectId]) return;

  var wrap = document.createElement('div');
  wrap.className = 'cselect ' + (variant === 'sm' ? 'cselect-sm' : 'cselect-full');

  var trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'cselect-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  var trigIco = document.createElement('i');
  trigIco.className = 'ti cselect-ico';
  var trigText = document.createElement('span');
  trigText.className = 'cselect-text';
  var trigBadge = document.createElement('span');
  trigBadge.className = 'cselect-badge';
  trigBadge.style.display = 'none';
  var trigArrow = document.createElement('i');
  trigArrow.className = 'ti ti-chevron-down cselect-arrow';

  trigger.appendChild(trigIco);
  trigger.appendChild(trigText);
  trigger.appendChild(trigBadge);
  trigger.appendChild(trigArrow);

  var menu = document.createElement('div');
  menu.className = 'cselect-menu';
  menu.setAttribute('role', 'listbox');

  sel.classList.add('native-select-hidden');
  sel.setAttribute('tabindex', '-1');
  sel.setAttribute('aria-hidden', 'true');
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  wrap.appendChild(trigger);
  wrap.appendChild(menu);

  var inst = { open: false, focusIdx: -1, setOpen: null, render: null };

  function updateFocusHighlight() {
    Array.prototype.forEach.call(menu.children, function(el, i) {
      el.classList.toggle('is-focused', i === inst.focusIdx);
      if (i === inst.focusIdx) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function setOpen(next) {
    if (next && sel.disabled) return;
    if (next) closeAllCustomSelects(selectId);
    inst.open = !!next;
    wrap.classList.toggle('open', inst.open);
    trigger.setAttribute('aria-expanded', inst.open ? 'true' : 'false');
    if (inst.open) {
      inst.focusIdx = Math.max(0, sel.selectedIndex);
      updateFocusHighlight();
    } else {
      inst.focusIdx = -1;
      updateFocusHighlight();
    }
  }

  function chooseIndex(idx) {
    if (idx < 0 || idx >= sel.options.length) return;
    var changed = sel.selectedIndex !== idx;
    sel.selectedIndex = idx;
    render();
    setOpen(false);
    trigger.focus();
    if (changed) {
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function render() {
    trigger.disabled = !!sel.disabled;
    if (sel.disabled && inst.open) setOpen(false);

    var curOpt = sel.options[sel.selectedIndex] || sel.options[0];
    if (curOpt) {
      var ico = curOpt.getAttribute('data-icon');
      if (ico) {
        trigIco.className = 'ti ' + ico + ' cselect-ico';
        trigIco.style.display = '';
      } else {
        trigIco.style.display = 'none';
      }
      trigText.textContent = curOpt.textContent;
      var badge = curOpt.getAttribute('data-badge');
      if (badge) {
        trigBadge.textContent = badge;
        trigBadge.style.display = '';
      } else {
        trigBadge.style.display = 'none';
      }
    }

    menu.innerHTML = '';
    Array.prototype.forEach.call(sel.options, function(opt, idx) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'cselect-opt' + (idx === sel.selectedIndex ? ' is-selected' : '');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', idx === sel.selectedIndex ? 'true' : 'false');

      var oIco = opt.getAttribute('data-icon');
      if (oIco) {
        var iEl = document.createElement('i');
        iEl.className = 'ti ' + oIco + ' cselect-opt-ico';
        item.appendChild(iEl);
      }

      var body = document.createElement('span');
      body.className = 'cselect-opt-body';
      var lbl = document.createElement('span');
      lbl.className = 'cselect-opt-label';
      lbl.textContent = opt.textContent;
      body.appendChild(lbl);
      var sub = opt.getAttribute('data-sub');
      if (sub) {
        var sEl = document.createElement('span');
        sEl.className = 'cselect-opt-sub';
        sEl.textContent = sub;
        body.appendChild(sEl);
      }
      item.appendChild(body);

      var bTxt = opt.getAttribute('data-badge');
      if (bTxt) {
        var bEl = document.createElement('span');
        bEl.className = 'cselect-badge';
        bEl.textContent = bTxt;
        item.appendChild(bEl);
      }

      var chk = document.createElement('i');
      chk.className = 'ti ti-check cselect-check';
      item.appendChild(chk);

      item.onclick = function() { chooseIndex(idx); };
      menu.appendChild(item);
    });
  }

  trigger.onclick = function() { setOpen(!inst.open); };
  wrap.onkeydown = function(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!inst.open) { setOpen(true); return; }
      var dir = e.key === 'ArrowDown' ? 1 : -1;
      inst.focusIdx = (inst.focusIdx + dir + sel.options.length) % sel.options.length;
      updateFocusHighlight();
    } else if (e.key === 'Home' && inst.open) {
      e.preventDefault(); inst.focusIdx = 0; updateFocusHighlight();
    } else if (e.key === 'End' && inst.open) {
      e.preventDefault(); inst.focusIdx = sel.options.length - 1; updateFocusHighlight();
    } else if ((e.key === 'Enter' || e.key === ' ') && inst.open && document.activeElement === trigger) {
      e.preventDefault();
      chooseIndex(inst.focusIdx >= 0 ? inst.focusIdx : sel.selectedIndex);
    } else if (e.key === 'Escape' && inst.open) {
      e.preventDefault();
      setOpen(false);
      trigger.focus();
    }
  };

  inst.setOpen = setOpen;
  inst.render = render;
  customSelects[selectId] = inst;
  render();
}

document.addEventListener('click', function(e) {
  if (!e.target.closest('.cselect')) closeAllCustomSelects();
});

function showStatus(panel, msg, type) {
  var el = document.getElementById('status-' + panel);
  el.style.display = 'block'; el.textContent = msg;
  var map = { info: ['var(--bg-accent)', 'var(--text-accent)', 'var(--border-accent)'], success: ['var(--bg-success)', 'var(--text-success)', 'var(--border-success)'], error: ['var(--bg-danger)', 'var(--text-danger)', 'var(--border-danger)'] };
  var c = map[type] || map.info;
  el.style.background = c[0]; el.style.color = c[1]; el.style.border = '0.5px solid ' + c[2];
}
function fmtBytes(n) { if (n >= 1073741824) return (n/1073741824).toFixed(2) + ' GB'; if (n >= 1048576) return (n/1048576).toFixed(1) + ' MB'; return Math.round(n/1024) + ' KB'; }
function fmtTime(s) { s = Math.max(0, Math.round(s)); var m = Math.floor(s/60); return m + ':' + String(s % 60).padStart(2, '0'); }

function renderChunkGrid(grid, prevKey, total, segs, combined, merging, noun) {
  var MAX = 400;                                   // max squares shown; longer videos are grouped
  var per = Math.max(1, Math.ceil(total / MAX));
  var cells = Math.ceil(total / per);
  var nextKey = cells * 1000 + per;
  if (prevKey !== nextKey) {                       // rebuild grid only when its size changes
    grid.innerHTML = '';
    for (var i = 0; i < cells; i++) { var d = document.createElement('i'); d.className = 'seg'; grid.appendChild(d); }
  }
  for (var c = 0; c < cells; c++) {
    var done = 0, active = 0, failed = 0, n = 0, merged = 0;
    for (var k = c * per; k < Math.min(total, (c + 1) * per); k++) {
      n++; var ch = segs.charAt(k);
      if (ch === '2') done++; else if (ch === '1') active++; else if (ch === '3') failed++;
      if (merging && k < combined) merged++;
    }
    var cls = 'seg';
    if (failed) cls += ' failed';
    else if (merged === n) cls += ' merged';
    else if (done === n) cls += ' done';
    else if (active) cls += ' downloading';
    else if (done) cls += ' partial';
    grid.children[c].className = cls;
    grid.children[c].title = per === 1 ? noun + ' ' + (c + 1) : noun + 's ' + (c * per + 1) + '–' + Math.min(total, (c + 1) * per);
  }
  return nextKey;
}

function setStageStep(elId, numId, state, text) {
  var el = document.getElementById(elId);
  el.className = 'dl-step' + (state ? ' ' + state : '');
  document.getElementById(numId).textContent = text;
}

var segGridKey = 0;
function renderSegments(info) {
  var live = document.getElementById('dl-live');
  live.style.display = 'block';
  var total = info.total || 0, segs = info.segs || '';
  var merging = info.stage === 'combine' || info.stage === 'convert' || info.stage === 'done';
  var combined = (info.stage === 'convert' || info.stage === 'done') ? total : (info.combined || 0);
  segGridKey = renderChunkGrid(document.getElementById('seg-grid'), segGridKey, total, segs, combined, merging, 'Chunk');

  var stage = info.stage;
  var order = ['playlist', 'download', 'combine', 'convert', 'done'];
  var at = order.indexOf(stage);
  setStageStep('step-download', 'step-download-n', at > 1 ? 'done' : (at === 1 ? 'active' : ''), (info.done || 0) + '/' + total);
  setStageStep('step-combine',  'step-combine-n',  at > 2 ? 'done' : (at === 2 ? 'active' : ''), (info.combined || 0) + '/' + total);
  setStageStep('step-convert',  'step-convert-n',  at > 3 ? 'done' : (at === 3 ? 'active' : ''), at > 3 ? '✓' : (at === 3 ? '…' : '–'));

  var parts = [];
  parts.push((info.done || 0) + ' of ' + total + ' chunks received');
  if (info.bytes) parts.push(fmtBytes(info.bytes));
  if (info.speed && stage === 'download') parts.push(fmtBytes(info.speed) + '/s');
  if (info.eta != null && stage === 'download') parts.push(fmtTime(info.eta) + ' left');
  if (info.failed) parts.push(info.failed + ' failed');
  document.getElementById('dl-stats').textContent = parts.join(' · ');
}

function setProgress(panel, pct) { document.getElementById('prog-wrap-' + panel).style.display = 'block'; document.getElementById('prog-bar-' + panel).style.width = pct + '%'; }

var files = {v: null, a: null};
function ev(e, t) { e.preventDefault(); hoverZone(t, true); }
function el(t) { if(!files[t]) hoverZone(t, false); }
function ed(e, t) { e.preventDefault(); hoverZone(t, false); var f = e.dataTransfer.files[0]; if(f) setF(t, f); }
function fi(e, t) { var f = e.target.files[0]; if(f) setF(t, f); }
function hoverZone(t, on) { document.getElementById('zone-'+t).style.background = on ? 'var(--bg-accent)' : ''; document.getElementById('zone-'+t).style.borderColor = on ? 'var(--border-accent)' : ''; }
function setF(t, f) {
  files[t] = f;
  var z = document.getElementById('zone-'+t); z.classList.add('active');
  document.getElementById('icon-'+t).style.color = 'var(--text-accent)';
  document.getElementById('lbl-'+t).style.color = 'var(--text-accent)';
  document.getElementById('sub-'+t).style.display = 'none';
  document.getElementById('fn-'+t).textContent = '✓ ' + (f.name.length > 26 ? f.name.substring(0,23)+'...' : f.name);
  document.getElementById('merge-btn').disabled = !(files.v && files.a);
}

async function doMerge() {
  var name = document.getElementById('out-name').value.trim() || 'merged_class';
  var outName = name.endsWith('.mp4') ? name : name + '.mp4';
  var btn = document.getElementById('merge-btn');
  
  btn.disabled = true; btn.style.cursor = 'not-allowed';
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Merging files...';
  setProgress('merge', 50);
  showStatus('merge', 'Merging the video and audio. Please wait...', 'info');

  try {
    let formData = new FormData();
    formData.append('video', files.v.name);
    formData.append('audio', files.a.name);
    formData.append('output', outName);

    let response = await fetch('/run-merge', { method: 'POST', body: formData });
    let result = await response.json();

    if (result.success) {
      setProgress('merge', 100);
      showStatus('merge', '"' + outName + '" was saved successfully.', 'success');
    } else throw new Error(result.error);
  } catch(e) { showStatus('merge', 'Error: ' + e.message, 'error'); }
  
  btn.disabled = false; btn.style.cursor = 'pointer';
  btn.innerHTML = '<i class="ti ti-arrows-join"></i>&nbsp;Merge Files';
}

function checkDlReady() {
  var url = document.getElementById('dl-url').value.trim();
  var name = document.getElementById('dl-name').value.trim();
  document.getElementById('dl-btn').disabled = !(url && name);
}

async function doDownload() {
  var url = document.getElementById('dl-url').value.trim();
  var name = document.getElementById('dl-name').value.trim();
  var outName = name.endsWith('.mp4') ? name : name + '.mp4';
  var btn = document.getElementById('dl-btn');
  
  btn.disabled = true; btn.style.cursor = 'not-allowed';
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Downloading...';
  setProgress('dl', 70);
  showStatus('dl', 'FFmpeg is downloading the video. This may take a while depending on the file size...', 'info');

  try {
    let formData = new FormData();
    formData.append('url', url);
    formData.append('output', outName);

    let response = await fetch('/run-download', { method: 'POST', body: formData });
    let result = await response.json();

    if (result.success) {
      setProgress('dl', 100);
      showStatus('dl', '"' + outName + '" was downloaded and saved successfully.', 'success');
      document.getElementById('dl-url').value = ''; 
      checkDlReady();
    } else throw new Error(result.error);
  } catch(e) { showStatus('dl', 'Error: ' + e.message, 'error'); }
  
  btn.disabled = false; btn.style.cursor = 'pointer';
  btn.innerHTML = '<i class="ti ti-download"></i>&nbsp;Download Video';
}

function checkLmReady() {
  var vurl = document.getElementById('lm-vurl').value.trim();
  var aurl = document.getElementById('lm-aurl').value.trim();
  var name = document.getElementById('lm-name').value.trim();
  document.getElementById('lm-btn').disabled = !(vurl && aurl && name);
}

async function doLinkMerge() {
  var vurl   = document.getElementById('lm-vurl').value.trim();
  var aurl   = document.getElementById('lm-aurl').value.trim();
  var name   = document.getElementById('lm-name').value.trim();
  var outName = name.endsWith('.mp4') ? name : name + '.mp4';
  var btn    = document.getElementById('lm-btn');

  btn.disabled = true; btn.style.cursor = 'not-allowed';
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Downloading and merging...';
  setProgress('lm', 30);
  showStatus('lm', 'FFmpeg is downloading the video and audio separately, then merging them...', 'info');

  try {
    let formData = new FormData();
    formData.append('video_url', vurl);
    formData.append('audio_url', aurl);
    formData.append('output', outName);

    setProgress('lm', 60);
    let response = await fetch('/run-link-merge', { method: 'POST', body: formData });
    let result = await response.json();

    if (result.success) {
      setProgress('lm', 100);
      showStatus('lm', '"' + outName + '" was downloaded and merged successfully.', 'success');
      document.getElementById('lm-vurl').value = '';
      document.getElementById('lm-aurl').value = '';
      checkLmReady();
    } else throw new Error(result.error);
  } catch(e) { showStatus('lm', 'Error: ' + e.message, 'error'); setProgress('lm', 0); }

  btn.disabled = false; btn.style.cursor = 'pointer';
  btn.innerHTML = '<i class="ti ti-arrows-join-2"></i>&nbsp;Download &amp; Merge';
}

var cvFile = null;
function cvOver(e) { e.preventDefault(); var z = document.getElementById('zone-c'); z.style.background = 'var(--bg-accent)'; z.style.borderColor = 'var(--border-accent)'; }
function cvLeave() { if (!cvFile) { var z = document.getElementById('zone-c'); z.style.background = ''; z.style.borderColor = ''; } }
function cvDrop(e) { e.preventDefault(); cvLeave(); var f = e.dataTransfer.files[0]; if (f) cvSet(f); }
function cvPick(e) { var f = e.target.files[0]; if (f) cvSet(f); }

function cvSet(f) {
  cvFile = f;
  document.getElementById('zone-c').classList.add('active');
  document.getElementById('icon-c').style.color = 'var(--text-accent)';
  document.getElementById('lbl-c').style.color = 'var(--text-accent)';
  document.getElementById('sub-c').style.display = 'none';
  document.getElementById('fn-c').textContent = '✓ ' + (f.name.length > 30 ? f.name.substring(0,27)+'...' : f.name);
  document.getElementById('cv-btn').disabled = false;
}

async function doConvert() {
  var name    = document.getElementById('cv-name').value.trim();
  var quality = document.getElementById('cv-quality').value;
  var btn     = document.getElementById('cv-btn');

  // Use the source filename if no output name was provided.
  if (!name) { var dot = cvFile.name.lastIndexOf('.'); name = dot > 0 ? cvFile.name.substring(0, dot) : cvFile.name; }
  var outName = name.endsWith('.mp4') ? name : name + '.mp4';

  btn.disabled = true; btn.style.cursor = 'not-allowed';
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Converting...';
  setProgress('cv', 40);
  showStatus('cv', quality === 'copy'
    ? 'Remuxing without re-encoding. This should be faster...'
    : 'FFmpeg is re-encoding the video to H.264. Large files may take several minutes...', 'info');

  try {
    let formData = new FormData();
    formData.append('source', cvFile.name);
    formData.append('output', outName);
    formData.append('quality', quality);

    let response = await fetch('/run-convert', { method: 'POST', body: formData });
    let result = await response.json();

    if (result.success) {
      setProgress('cv', 100);
      showStatus('cv', '"' + outName + '" was saved successfully.', 'success');
    } else throw new Error(result.error);
  } catch(e) { showStatus('cv', 'Error: ' + e.message, 'error'); setProgress('cv', 0); }

  btn.disabled = false; btn.style.cursor = 'pointer';
  btn.innerHTML = '<i class="ti ti-refresh"></i>&nbsp;Convert Video';
}

// ─── HLS Download Tab ───────────────────────────────────────────────

var hlsSelectedRes = null;

function parseResFromUrl(url) {
  if (!url) return null;
  url = url.trim().replace(/^["'`]|["'`]$/g, '');
  var m = url.match(/\/(\d{3,4})\/|\b(\d{3,4})_out/);
  return m ? parseInt(m[1] || m[2], 10) : null;
}

function renderPills(resolutions, activeRes) {
  var container = document.getElementById('hls-pills-row');
  container.innerHTML = '';
  var allCandidates = [1080, 720, 480, 360, 240];

  allCandidates.forEach(function(r) {
    var pill = document.createElement('button');
    pill.className = 'res-pill';
    pill.textContent = r + 'p';
    pill.setAttribute('data-res', r);

    if (resolutions.indexOf(r) === -1) {
      pill.disabled = true;
    } else {
      pill.onclick = function() { selectRes(r); };
      if (r === activeRes) {
        pill.classList.add('active');
        hlsSelectedRes = r;
      }
    }
    container.appendChild(pill);
  });

  document.getElementById('hls-res-pills').style.display = 'block';
}

function checkHlsReady() {
  var url = (document.getElementById('hls-url').value || '').trim();
  var name = (document.getElementById('hls-name').value || '').trim();

  var detectBtn = document.getElementById('hls-detect-btn');
  if (detectBtn) detectBtn.disabled = !url;

  var clearBtn = document.getElementById('hls-clear-btn');
  if (clearBtn) clearBtn.disabled = !(url || name || hlsSelectedRes);

  var dlBtn = document.getElementById('hls-dl-btn');
  if (dlBtn) dlBtn.disabled = !(url && (hlsSelectedRes || parseResFromUrl(url)));
}

function clearHlsForm() {
  var urlInput = document.getElementById('hls-url');
  var nameInput = document.getElementById('hls-name');
  if (urlInput) urlInput.value = '';
  if (nameInput) nameInput.value = '';

  hlsSelectedRes = null;

  var pillsContainer = document.getElementById('hls-res-pills');
  if (pillsContainer) pillsContainer.style.display = 'none';
  var pillsRow = document.getElementById('hls-pills-row');
  if (pillsRow) pillsRow.innerHTML = '';

  var liveBox = document.getElementById('dl-live');
  if (liveBox) liveBox.style.display = 'none';
  var progWrap = document.getElementById('prog-wrap-hls');
  var progBar = document.getElementById('prog-bar-hls');
  if (progWrap) progWrap.style.display = 'none';
  if (progBar) progBar.style.width = '0%';

  var statusBox = document.getElementById('status-hls');
  if (statusBox) {
    statusBox.style.display = 'none';
    statusBox.textContent = '';
  }

  var detectBtn = document.getElementById('hls-detect-btn');
  if (detectBtn) {
    detectBtn.disabled = true;
    detectBtn.innerHTML = '<i class="ti ti-search"></i> Detect Resolutions';
  }

  var clearBtn = document.getElementById('hls-clear-btn');
  if (clearBtn) clearBtn.disabled = true;

  var dlBtn = document.getElementById('hls-dl-btn');
  if (dlBtn) {
    dlBtn.disabled = true;
    dlBtn.style.cursor = 'not-allowed';
    dlBtn.innerHTML = '<i class="ti ti-download"></i> Download Lecture';
  }

  if (urlInput) urlInput.focus();
}

function handleHlsUrlChange() {
  var urlInput = document.getElementById('hls-url');
  var rawUrl = urlInput.value.trim();
  var cleanUrl = rawUrl.replace(/^["'`]|["'`]$/g, '');
  if (rawUrl !== cleanUrl) {
    urlInput.value = cleanUrl;
  }

  if (cleanUrl) {
    var detected = parseResFromUrl(cleanUrl);
    if (detected && !hlsSelectedRes) {
      hlsSelectedRes = detected;
      renderPills([detected], detected);
    }

    var nameInput = document.getElementById('hls-name');
    // Only auto-fill suggestion if the user hasn't typed anything yet
    if (!nameInput.value.trim()) {
      var vidMatch = cleanUrl.match(/\/videos\/([a-zA-Z0-9_-]+)/);
      nameInput.value = vidMatch ? ('Lecture-' + vidMatch[1].slice(-6)) : ('Class-' + (hlsSelectedRes || 720) + 'p');
    }
  }

  checkHlsReady();
}

async function detectResolutions() {
  var url = (document.getElementById('hls-url').value || '').trim().replace(/^["'`]|["'`]$/g, '');
  if (!url) return;

  var btn = document.getElementById('hls-detect-btn');
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Detecting...';

  try {
    let response = await fetch('/probe-resolutions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ts_url: url })
    });
    let result = await response.json();

    if (result.error) throw new Error(result.error);

    var resolutions = result.resolutions || [];
    var active = hlsSelectedRes || result.active;

    renderPills(resolutions, active);
    checkHlsReady();

  } catch(e) {
    var fallbackRes = hlsSelectedRes || parseResFromUrl(url) || 720;
    renderPills([fallbackRes], fallbackRes);
    showStatus('hls', 'Note: Could not detect other resolutions (' + e.message + '). Active ' + fallbackRes + 'p is ready to download.', 'info');
  }

  btn.disabled = false;
  btn.innerHTML = '<i class="ti ti-search"></i>&nbsp;Detect Resolutions';
}

function selectRes(r) {
  hlsSelectedRes = r;
  var pills = document.querySelectorAll('#hls-pills-row .res-pill');
  pills.forEach(function(p) {
    p.classList.toggle('active', parseInt(p.getAttribute('data-res')) === r);
  });
  checkHlsReady();
}

async function startHlsDownload() {
  var url  = (document.getElementById('hls-url').value || '').trim().replace(/^["'`]|["'`]$/g, '');
  var name = document.getElementById('hls-name').value.trim();
  var btn  = document.getElementById('hls-dl-btn');

  if (!url) {
    showStatus('hls', 'Please paste a .ts URL first.', 'error');
    return;
  }

  if (!hlsSelectedRes) {
    hlsSelectedRes = parseResFromUrl(url) || 720;
  }

  if (!name) {
    name = 'Lecture-' + hlsSelectedRes + 'p';
    document.getElementById('hls-name').value = name;
  }

  // Normalize .mp4 extension
  var outName = name.endsWith('.mp4') ? name.slice(0, -4) : name;

  btn.disabled = true; btn.style.cursor = 'not-allowed';
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Starting...';
  document.getElementById('hls-detect-btn').disabled = true;
  document.getElementById('hls-clear-btn').disabled = true;
  setProgress('hls', 0);
  segGridKey = 0;
  document.getElementById('dl-live').style.display = 'none';
  showStatus('hls', 'Starting download...', 'info');

  try {
    let response = await fetch('/run-hls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ts_url: url,
        resolution: hlsSelectedRes,
        output_name: outName
      })
    });
    let result = await response.json();

    if (result.error) throw new Error(result.error);

    var jobId = result.job_id;

    // Open SSE stream for progress
    var evtSource = new EventSource('/hls-progress/' + jobId);

    evtSource.onmessage = function(event) {
      var data = event.data;

      if (data === '[DONE]') {
        evtSource.close();
        btn.disabled = false; btn.style.cursor = 'pointer';
        btn.innerHTML = '<i class="ti ti-download"></i>&nbsp;Download Lecture';
        document.getElementById('hls-detect-btn').disabled = false;
        document.getElementById('hls-clear-btn').disabled = false;
        return;
      }

      try {
        var info = JSON.parse(data);
        setProgress('hls', info.pct || 0);
        if (info.total) renderSegments(info);

        if (info.status === 'error') {
          showStatus('hls', 'Error: ' + (info.msg || 'Unknown error'), 'error');
          evtSource.close();
          btn.disabled = false; btn.style.cursor = 'pointer';
          btn.innerHTML = '<i class="ti ti-download"></i>&nbsp;Download Lecture';
          document.getElementById('hls-detect-btn').disabled = false;
          document.getElementById('hls-clear-btn').disabled = false;
        } else if (info.pct >= 100 && info.file) {
          setProgress('hls', 100);
          showStatus('hls', '✅ Done — saved to downloads/' + info.file, 'success');
        } else {
          showStatus('hls', info.msg || 'Working...', 'info');
        }
      } catch(parseErr) {
        // Ignore unparseable messages
      }
    };

    evtSource.onerror = function() {
      evtSource.close();
      showStatus('hls', 'Connection to server lost. Check the server console for details.', 'error');
      btn.disabled = false; btn.style.cursor = 'pointer';
      btn.innerHTML = '<i class="ti ti-download"></i>&nbsp;Download Lecture';
      document.getElementById('hls-detect-btn').disabled = false;
      document.getElementById('hls-clear-btn').disabled = false;
    };

  } catch(e) {
    showStatus('hls', 'Error: ' + e.message, 'error');
    btn.disabled = false; btn.style.cursor = 'pointer';
    btn.innerHTML = '<i class="ti ti-download"></i>&nbsp;Download Lecture';
    document.getElementById('hls-detect-btn').disabled = false;
    document.getElementById('hls-clear-btn').disabled = false;
  }
}

// ─── yt-dlp Download Tab ────────────────────────────────────────────

var ytNameEdited = false;
var YT_COOKIES_KEY = '10crsd_yt_cookies';
var ytState = {
  lastUrl: '',
  videos: [],
  audios: [],
  selectedVideoIdx: 0,
  selectedVideoId: '',
  selectedHeight: 'best',
  selectedAudio: 'best',
  selectedFormat: 'mp4',
  muxedOnly: false,
  cookiesBrowser: 'none',
  jsRuntime: undefined,
  fetchCtrl: null,
  fetchTimer: null,
  activeJobId: null,
  evtSource: null,
  gridKey: 0
};

function setElDisplay(id, val) {
  var el = document.getElementById(id);
  if (el) el.style.display = val;
}

function isYoutubeUrl(url) {
  return /^https?:\/\/(?:[a-z0-9-]+\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)(?:[/:?#]|$)/i.test(url || '');
}

function setYtNotice(warnings) {
  var box = document.getElementById('yt-notice');
  if (!box) return;
  if (warnings && warnings.length) {
    box.textContent = warnings.join(' ');
    box.style.display = 'block';
  } else {
    box.textContent = '';
    box.style.display = 'none';
  }
}

function initYtCookies() {
  var sel = document.getElementById('yt-cookies');
  if (!sel) return;
  var saved = null;
  try { saved = localStorage.getItem(YT_COOKIES_KEY); } catch (e) {}
  if (saved && sel.querySelector('option[value="' + saved + '"]')) {
    sel.value = saved;
    ytState.cookiesBrowser = saved;
  }
  syncCustomSelect('yt-cookies');

  fetch('/ytdlp/browsers')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      var detected = (data && data.detected) || [];
      detected.forEach(function(b) {
        var opt = sel.querySelector('option[value="' + b + '"]');
        if (opt) opt.setAttribute('data-badge', 'Detected');
      });
      ytState.jsRuntime = data ? data.js_runtime : null;
      if (!saved && detected.length) {
        var pref = ['chrome', 'brave'].find(function(b) { return detected.indexOf(b) !== -1; }) || detected[0];
        sel.value = pref;
        ytState.cookiesBrowser = pref;
      }
      syncCustomSelect('yt-cookies');
      if (!ytState.jsRuntime && ytState.cookiesBrowser !== 'none') {
        setYtNotice(['Deno JS runtime not detected — YouTube Premium cookies require Deno (curl -fsSL https://deno.land/install.sh | sh).']);
      }
    })
    .catch(function() {});
}

function handleYtCookiesChange() {
  var sel = document.getElementById('yt-cookies');
  ytState.cookiesBrowser = sel ? sel.value : 'none';
  try { localStorage.setItem(YT_COOKIES_KEY, ytState.cookiesBrowser); } catch (e) {}
  if (ytState.jsRuntime === null && ytState.cookiesBrowser !== 'none') {
    setYtNotice(['Deno JS runtime not detected — YouTube Premium cookies require Deno (curl -fsSL https://deno.land/install.sh | sh).']);
  } else if (ytState.cookiesBrowser === 'none') {
    setYtNotice([]);
  }
  var url = (document.getElementById('yt-url').value || '').trim();
  if (url && !ytState.activeJobId) {
    fetchYtInfo();
  }
}

function fmtBitrate(kbps) {
  if (!kbps || kbps <= 0) return '';
  return kbps >= 1000 ? (kbps / 1000).toFixed(1) + ' Mbps' : Math.round(kbps) + ' kbps';
}

function fmtDuration(sec) {
  if (!sec || sec <= 0) return '';
  sec = Math.round(sec);
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  return h > 0
    ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
    : m + ':' + String(s).padStart(2, '0');
}

function isAudioFormat(fmt) {
  return fmt === 'mp3' || fmt === 'm4a';
}

function resetYtOptionsToDefaults() {
  ytState.videos = [];
  ytState.audios = [];
  ytState.selectedVideoIdx = 0;
  ytState.selectedVideoId = '';
  ytState.selectedHeight = 'best';
  ytState.selectedAudio = 'best';
  ytState.muxedOnly = false;

  setElDisplay('yt-meta', 'none');
  setElDisplay('yt-premium-badge', 'none');
  setYtNotice([]);
  var vRow = document.getElementById('yt-video-pills');
  if (vRow) {
    vRow.innerHTML = '<button type="button" class="res-pill active" data-vidx="0">Auto (Highest)</button>';
  }
  var aRow = document.getElementById('yt-audio-pills');
  if (aRow) {
    aRow.innerHTML =
      '<button type="button" class="res-pill active" data-audio="best" onclick="selectYtAudio(\'best\')">Auto (Best)</button>' +
      '<button type="button" class="res-pill" data-audio="none" onclick="selectYtAudio(\'none\')">No Audio</button>';
  }
  updateYtControls();
}

function renderYtVideoPills() {
  var row = document.getElementById('yt-video-pills');
  row.innerHTML = '';
  if (!ytState.videos.length) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'res-pill active';
    b.textContent = 'Auto (Highest)';
    row.appendChild(b);
    return;
  }

  if (ytState.selectedVideoIdx >= ytState.videos.length) {
    ytState.selectedVideoIdx = 0;
  }
  var activeV = ytState.videos[ytState.selectedVideoIdx];
  ytState.selectedVideoId = activeV.id || '';
  ytState.selectedHeight = (activeV.height !== null && activeV.height !== undefined) ? activeV.height : 'best';
  ytState.muxedOnly = !!activeV.muxed_only;

  ytState.videos.forEach(function(v, idx) {
    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'res-pill' + (v.is_premium ? ' premium' : '') + (idx === ytState.selectedVideoIdx ? ' active' : '');
    pill.setAttribute('data-vidx', String(idx));
    if (v.is_premium) {
      var ico = document.createElement('i');
      ico.className = 'ti ti-crown';
      pill.appendChild(ico);
      pill.appendChild(document.createTextNode(' ' + v.label));
    } else {
      pill.textContent = v.label;
    }
    pill.onclick = function() { selectYtVideo(idx); };
    row.appendChild(pill);
  });
}

function renderYtAudioPills() {
  var row = document.getElementById('yt-audio-pills');
  row.innerHTML = '';

  if (ytState.videos.length && !ytState.audios.length && ytState.muxedOnly && !isAudioFormat(ytState.selectedFormat)) {
    ytState.selectedAudio = 'best';
    var inc = document.createElement('button');
    inc.type = 'button';
    inc.className = 'res-pill active';
    inc.textContent = 'Included in video';
    row.appendChild(inc);
    return;
  }

  if (ytState.audios.length) {
    var hasCur = ytState.selectedAudio === 'none' || ytState.audios.some(function(a) { return a.id === ytState.selectedAudio; });
    if (!hasCur) {
      ytState.selectedAudio = ytState.audios[0].id;
    }
    ytState.audios.forEach(function(a) {
      var pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'res-pill' + (a.is_premium ? ' premium' : '') + (ytState.selectedAudio === a.id ? ' active' : '');
      pill.setAttribute('data-audio', a.id);
      if (a.is_premium) {
        var ico = document.createElement('i');
        ico.className = 'ti ti-crown';
        pill.appendChild(ico);
        pill.appendChild(document.createTextNode(' ' + a.label));
      } else {
        pill.textContent = a.label;
      }
      pill.onclick = function() { selectYtAudio(a.id); };
      row.appendChild(pill);
    });
  } else {
    var bestBtn = document.createElement('button');
    bestBtn.type = 'button';
    bestBtn.className = 'res-pill' + (ytState.selectedAudio === 'best' ? ' active' : '');
    bestBtn.setAttribute('data-audio', 'best');
    bestBtn.textContent = 'Auto (Best)';
    bestBtn.onclick = function() { selectYtAudio('best'); };
    row.appendChild(bestBtn);
  }

  var noneBtn = document.createElement('button');
  noneBtn.type = 'button';
  noneBtn.className = 'res-pill' + (ytState.selectedAudio === 'none' ? ' active' : '');
  noneBtn.setAttribute('data-audio', 'none');
  noneBtn.textContent = 'No Audio';
  noneBtn.disabled = isAudioFormat(ytState.selectedFormat);
  noneBtn.onclick = function() { selectYtAudio('none'); };
  row.appendChild(noneBtn);
}

function updateYtControls() {
  var fmt = ytState.selectedFormat;
  var audioOnly = isAudioFormat(fmt);

  document.getElementById('yt-ext-badge').textContent = '.' + fmt;
  document.getElementById('yt-video-box').classList.toggle('is-disabled', audioOnly);
  document.getElementById('yt-format-detail').textContent = audioOnly ? 'Audio only' : 'Video + Audio';

  var vDetail = 'Highest available (auto)';
  var resTag = 'Best';
  if (audioOnly) {
    vDetail = 'Skipped (audio-only)';
  } else if (ytState.videos.length) {
    var vMatch = ytState.videos[ytState.selectedVideoIdx] || ytState.videos[0];
    if (vMatch) {
      resTag = vMatch.label;
      var bits = [vMatch.label + (vMatch.hdr ? ' HDR' : '')];
      if (vMatch.vcodec) bits.push(vMatch.vcodec);
      if (vMatch.tbr) bits.push(fmtBitrate(vMatch.tbr));
      if (vMatch.size) bits.push('~' + fmtBytes(vMatch.size));
      vDetail = bits.join(' · ');
    }
  }
  document.getElementById('yt-video-detail').textContent = vDetail;

  var aDetail = 'Best available (auto)';
  var audioTag = '';
  if (ytState.selectedAudio === 'none') {
    aDetail = 'Muted (video only)';
  } else if (ytState.videos.length && !ytState.audios.length && ytState.muxedOnly && !audioOnly) {
    aDetail = 'Combined with video';
  } else if (ytState.audios.length) {
    var aMatch = ytState.audios.find(function(a) { return a.id === ytState.selectedAudio; }) || ytState.audios[0];
    if (aMatch) {
      audioTag = aMatch.label;
      var aBits = [aMatch.label];
      if (aMatch.size) aBits.push('~' + fmtBytes(aMatch.size));
      aDetail = aBits.join(' · ');
    }
  }
  document.getElementById('yt-audio-detail').textContent = aDetail;

  if (!ytState.activeJobId) {
    var dlBtn = document.getElementById('yt-dl-btn');
    dlBtn.innerHTML = audioOnly
      ? '<i class="ti ti-download"></i>&nbsp;Download ' + fmt.toUpperCase() + (audioTag ? ' (' + audioTag + ')' : '')
      : '<i class="ti ti-download"></i>&nbsp;Download ' + fmt.toUpperCase() + ' (' + resTag + ')';
  }
  checkYtReady();
}

function selectYtVideo(idx) {
  var v = ytState.videos[idx];
  if (!v) return;
  ytState.selectedVideoIdx = idx;
  ytState.selectedVideoId = v.id || '';
  ytState.selectedHeight = (v.height !== null && v.height !== undefined) ? v.height : 'best';
  ytState.muxedOnly = !!v.muxed_only;
  document.querySelectorAll('#yt-video-pills .res-pill').forEach(function(p) {
    p.classList.toggle('active', p.getAttribute('data-vidx') === String(idx));
  });
  renderYtAudioPills();
  updateYtControls();
}

function selectYtAudio(audioId) {
  if (audioId === 'none' && isAudioFormat(ytState.selectedFormat)) return;
  ytState.selectedAudio = audioId;
  document.querySelectorAll('#yt-audio-pills .res-pill').forEach(function(p) {
    p.classList.toggle('active', p.getAttribute('data-audio') === audioId);
  });
  updateYtControls();
}

function selectYtFormat(fmt) {
  ytState.selectedFormat = fmt;
  if (isAudioFormat(fmt) && ytState.selectedAudio === 'none') {
    ytState.selectedAudio = ytState.audios.length ? ytState.audios[0].id : 'best';
  }
  document.querySelectorAll('#yt-format-pills .res-pill').forEach(function(p) {
    p.classList.toggle('active', p.getAttribute('data-fmt') === fmt);
  });
  renderYtAudioPills();
  updateYtControls();
}

function checkYtReady() {
  var url = (document.getElementById('yt-url').value || '').trim();
  var name = (document.getElementById('yt-name').value || '').trim();
  var busy = !!ytState.activeJobId;
  document.getElementById('yt-fetch-btn').disabled = busy || !url;
  document.getElementById('yt-clear-btn').disabled = busy || !(url || name || ytState.videos.length);
  document.getElementById('yt-dl-btn').disabled = busy || !url;
  var cSel = document.getElementById('yt-cookies');
  if (cSel && cSel.disabled !== busy) {
    cSel.disabled = busy;
    syncCustomSelect('yt-cookies');
  }
}

function handleYtUrlChange() {
  var inp = document.getElementById('yt-url');
  var raw = inp.value.trim();
  var clean = raw.replace(/^["'`]|["'`]$/g, '');
  if (raw !== clean) inp.value = clean;

  if (clean !== ytState.lastUrl) {
    ytState.lastUrl = clean;
    ytNameEdited = false;
    document.getElementById('yt-name').value = '';
    if (ytState.fetchCtrl) {
      ytState.fetchCtrl.abort();
      ytState.fetchCtrl = null;
    }
    clearTimeout(ytState.fetchTimer);
    resetYtOptionsToDefaults();
    if (/^https?:\/\/\S+\.\S+/i.test(clean)) {
      ytState.fetchTimer = setTimeout(fetchYtInfo, 300);
    }
  }
  checkYtReady();
}

async function fetchYtInfo() {
  clearTimeout(ytState.fetchTimer);
  var url = (document.getElementById('yt-url').value || '').trim().replace(/^["'`]|["'`]$/g, '');
  if (!url || ytState.activeJobId) return;

  if (ytState.fetchCtrl) ytState.fetchCtrl.abort();
  ytState.fetchCtrl = new AbortController();

  var btn = document.getElementById('yt-fetch-btn');
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Fetching...';
  var cookieMode = ytState.cookiesBrowser && ytState.cookiesBrowser !== 'none' && isYoutubeUrl(url);
  setYtNotice([]);
  showStatus('yt', cookieMode
    ? 'Checking available video & audio resolutions (using ' + ytState.cookiesBrowser + ' YouTube cookies)...'
    : 'Checking available video & audio resolutions...', 'info');

  try {
    var resp = await fetch('/ytdlp/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: url, cookies_browser: ytState.cookiesBrowser }),
      signal: ytState.fetchCtrl.signal
    });
    var result = await resp.json();
    if (!result.success) throw new Error(result.error || 'Could not fetch video info.');

    ytState.videos = result.videos || [];
    ytState.audios = result.audios || [];
    ytState.selectedVideoIdx = 0;
    ytState.selectedVideoId = ytState.videos.length ? (ytState.videos[0].id || '') : '';
    ytState.selectedHeight = 'best';
    ytState.selectedAudio = ytState.audios.length ? ytState.audios[0].id : 'best';

    var meta = result.meta || {};
    var thumb = document.getElementById('yt-thumb');
    if (thumb) {
      if (meta.thumbnail) {
        thumb.src = meta.thumbnail;
        thumb.style.display = 'block';
      } else {
        thumb.style.display = 'none';
      }
    }
    var titleEl = document.getElementById('yt-title');
    if (titleEl) titleEl.textContent = meta.title || 'Video';
    setElDisplay('yt-premium-badge', result.has_premium ? 'inline-flex' : 'none');
    var subParts = [];
    if (meta.uploader) subParts.push(meta.uploader);
    var dur = fmtDuration(meta.duration);
    if (dur) subParts.push(dur);
    var subEl = document.getElementById('yt-sub');
    if (subEl) subEl.textContent = subParts.join(' · ');
    setElDisplay('yt-meta', 'flex');
    setYtNotice(result.warnings || []);

    var nameInput = document.getElementById('yt-name');
    if (nameInput && !ytNameEdited && meta.title) {
      nameInput.value = meta.title.replace(/[\\/:*?"<>|]+/g, '-').trim();
    }

    renderYtVideoPills();
    renderYtAudioPills();
    updateYtControls();

    var statusBox = document.getElementById('status-yt');
    if (statusBox) {
      statusBox.style.display = 'none';
      statusBox.textContent = '';
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      showStatus('yt', 'Error: ' + e.message, 'error');
    }
  } finally {
    ytState.fetchCtrl = null;
    btn.innerHTML = '<i class="ti ti-search"></i>&nbsp;Fetch Qualities';
    checkYtReady();
  }
}

function renderYtProgress(info) {
  var live = document.getElementById('yt-live');
  live.style.display = 'block';

  var total = info.total || 0;
  var segs = info.segs || '';
  var merging = info.stage === 'merge' || info.stage === 'done';
  var combined = info.stage === 'done' ? total : (info.combined || 0);
  if (total > 0) {
    ytState.gridKey = renderChunkGrid(
      document.getElementById('yt-seg-grid'),
      ytState.gridKey,
      total,
      segs,
      combined,
      merging,
      'Chunk'
    );
  }

  var mode = info.mode || 'va';
  var stage = info.stage || 'prepare';
  var vStep = document.getElementById('yt-step-video');
  var aStep = document.getElementById('yt-step-audio');
  var mLbl  = document.getElementById('yt-step-merge-lbl');

  if (mode === 'a') {
    vStep.style.display = 'none';
    aStep.style.display = 'flex';
    mLbl.textContent = 'Convert';
    setStageStep('yt-step-audio', 'yt-step-audio-n', stage === 'audio' ? 'active' : (stage === 'merge' || stage === 'done' ? 'done' : ''), info.a_text || '0%');
    setStageStep('yt-step-merge', 'yt-step-merge-n', stage === 'merge' ? 'active' : (stage === 'done' ? 'done' : ''), info.m_text || '–');
  } else if (mode === 'v') {
    vStep.style.display = 'flex';
    aStep.style.display = 'none';
    mLbl.textContent = 'Finalize';
    setStageStep('yt-step-video', 'yt-step-video-n', stage === 'video' ? 'active' : (stage === 'merge' || stage === 'done' ? 'done' : ''), info.v_text || '0%');
    setStageStep('yt-step-merge', 'yt-step-merge-n', stage === 'merge' ? 'active' : (stage === 'done' ? 'done' : ''), info.m_text || '–');
  } else {
    vStep.style.display = 'flex';
    aStep.style.display = 'flex';
    mLbl.textContent = 'Merge';
    setStageStep('yt-step-video', 'yt-step-video-n', stage === 'video' ? 'active' : (stage === 'audio' || stage === 'merge' || stage === 'done' ? 'done' : ''), info.v_text || '0%');
    setStageStep('yt-step-audio', 'yt-step-audio-n', stage === 'audio' ? 'active' : (stage === 'merge' || stage === 'done' ? 'done' : ''), info.a_text || '–');
    setStageStep('yt-step-merge', 'yt-step-merge-n', stage === 'merge' ? 'active' : (stage === 'done' ? 'done' : ''), info.m_text || '–');
  }

  var parts = [];
  if (total > 0 && stage !== 'merge' && stage !== 'done') {
    parts.push((info.done || 0) + ' of ' + total + ' chunks');
  }
  if (info.bytes) {
    var sz = fmtBytes(info.bytes);
    if (info.total_bytes && info.total_bytes >= info.bytes && (stage === 'video' || stage === 'audio')) {
      sz += ' / ' + fmtBytes(info.total_bytes);
    }
    parts.push(sz);
  }
  if (info.speed && (stage === 'video' || stage === 'audio')) {
    parts.push(fmtBytes(info.speed) + '/s');
  }
  if (info.eta != null && (stage === 'video' || stage === 'audio')) {
    parts.push(fmtTime(info.eta) + ' left');
  }
  document.getElementById('yt-dl-stats').textContent = parts.join(' · ');
}

function finishYtUi() {
  if (ytState.evtSource) {
    ytState.evtSource.close();
    ytState.evtSource = null;
  }
  ytState.activeJobId = null;
  document.getElementById('yt-cancel-btn').style.display = 'none';
  document.getElementById('yt-cancel-btn').disabled = false;
  updateYtControls();
}

async function startYtDownload() {
  var url  = (document.getElementById('yt-url').value || '').trim().replace(/^["'`]|["'`]$/g, '');
  var name = (document.getElementById('yt-name').value || '').trim();
  if (!url) {
    showStatus('yt', 'Please paste a video URL first.', 'error');
    return;
  }

  if (ytState.fetchCtrl) {
    ytState.fetchCtrl.abort();
    ytState.fetchCtrl = null;
  }
  clearTimeout(ytState.fetchTimer);

  ytState.activeJobId = 'starting';
  ytState.gridKey = 0;
  document.getElementById('yt-live').style.display = 'none';
  document.getElementById('yt-seg-grid').innerHTML = '';
  document.getElementById('yt-dl-stats').textContent = '';
  setProgress('yt', 0);
  showStatus('yt', 'Starting yt-dlp...', 'info');

  var dlBtn = document.getElementById('yt-dl-btn');
  dlBtn.disabled = true;
  dlBtn.innerHTML = '<i class="ti ti-loader"></i>&nbsp;Downloading...';
  document.getElementById('yt-cancel-btn').style.display = 'inline-flex';
  checkYtReady();

  try {
    var resp = await fetch('/ytdlp/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: url,
        video_id: ytState.selectedVideoId || '',
        height: ytState.selectedHeight === 'best' ? null : ytState.selectedHeight,
        muxed_only: ytState.muxedOnly,
        audio_id: ytState.selectedAudio,
        out_format: ytState.selectedFormat,
        output_name: name,
        cookies_browser: ytState.cookiesBrowser
      })
    });
    var result = await resp.json();
    if (result.error) throw new Error(result.error);

    ytState.activeJobId = result.job_id;
    var es = new EventSource('/ytdlp/progress/' + result.job_id);
    ytState.evtSource = es;

    es.onmessage = function(event) {
      if (event.data === '[DONE]') {
        finishYtUi();
        return;
      }
      try {
        var info = JSON.parse(event.data);
        setProgress('yt', info.pct || 0);
        if (info.total || info.stage === 'merge' || info.stage === 'done') {
          renderYtProgress(info);
        }
        if (info.status === 'error') {
          showStatus('yt', 'Error: ' + (info.msg || 'Download failed.'), 'error');
          finishYtUi();
        } else if (info.status === 'cancelled') {
          showStatus('yt', 'Download cancelled.', 'info');
          finishYtUi();
        } else if (info.status === 'done' && info.file) {
          setProgress('yt', 100);
          showStatus('yt', '✅ Done — saved to downloads/' + info.file, 'success');
          finishYtUi();
        } else {
          showStatus('yt', info.msg || 'Downloading...', 'info');
        }
      } catch (parseErr) {
        // Ignore unparseable messages
      }
    };

    es.onerror = function() {
      showStatus('yt', 'Connection to server lost. Check the server console for details.', 'error');
      finishYtUi();
    };
  } catch (e) {
    showStatus('yt', 'Error: ' + e.message, 'error');
    finishYtUi();
  }
}

async function cancelYtDownload() {
  if (!ytState.activeJobId || ytState.activeJobId === 'starting') return;
  var cancelBtn = document.getElementById('yt-cancel-btn');
  cancelBtn.disabled = true;
  try {
    await fetch('/ytdlp/cancel/' + ytState.activeJobId, { method: 'POST' });
  } catch (e) {
    // SSE will handle UI reset
  }
}

function clearYtForm() {
  if (ytState.activeJobId) return;
  clearTimeout(ytState.fetchTimer);
  if (ytState.fetchCtrl) {
    ytState.fetchCtrl.abort();
    ytState.fetchCtrl = null;
  }
  ytState.lastUrl = '';
  ytNameEdited = false;
  ytState.gridKey = 0;

  var urlInput = document.getElementById('yt-url');
  if (urlInput) urlInput.value = '';
  var nameInput = document.getElementById('yt-name');
  if (nameInput) nameInput.value = '';
  setElDisplay('yt-live', 'none');
  setElDisplay('prog-wrap-yt', 'none');
  var progBar = document.getElementById('prog-bar-yt');
  if (progBar) progBar.style.width = '0%';
  var statusBox = document.getElementById('status-yt');
  if (statusBox) {
    statusBox.style.display = 'none';
    statusBox.textContent = '';
  }

  resetYtOptionsToDefaults();
  if (urlInput) urlInput.focus();
}

initCustomSelect('cv-quality', 'full');
initCustomSelect('yt-cookies', 'sm');
initYtCookies();
try {
  var savedTab = localStorage.getItem(ACTIVE_TAB_KEY);
  if (savedTab && VALID_TABS.indexOf(savedTab) !== -1) switchTab(savedTab, true);
} catch (e) {}
