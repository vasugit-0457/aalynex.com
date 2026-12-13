// ═══════════════════════════════════════════════
//  CREATOR — dashboard, workflow, projects, profile, browse
// ═══════════════════════════════════════════════
let axProjectAudience = 'invite';
let axMarketRestoreFooterScroll = false;
function axSetProjectAudience(mode, source) {
  if (mode !== 'invite' && mode !== 'market') return;
  axMarketRestoreFooterScroll = source === 'footer';
  axProjectAudience = mode;
  if (mode === 'market') selFreelancerIds = [];
  const main = document.getElementById('c-main');
  if (main) main.innerHTML = cNew();
}
function cPage(p, el) {
  document.querySelectorAll('#screen-creator .nav-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');
  closeSidebar('creator');
  currentCreatorPage = p;
  _pushNav({ view: 'creator', page: p });
  if (p !== 'new') activeManageProjectId = null;
  if (p === 'new') {
    if (!activeManageProjectId) { wfStep = 0; selContent = ''; selFreelancerIds = []; newProjectDraft = {}; newProjectFiles = []; axProjectAudience = 'invite'; }
  } else {
    activeManageProjectId = null;
  }

const _navT = _navTicket();
renderC(p);
if (supaClient && CU) {
  syncFromSupabase(CU).then(() => {
    // a newer nav click landed while this sync was in flight - drop the repaint
    if (_navStale(_navT) || currentCreatorPage !== p) return;
// These AI pages hold their own state (typed input, generated results)
// and read nothing from the synced project data, so a background
// repaint would only blink and wipe the user's work.
if (p === 'aisuggest' || p === 'analyzer' || p === 'thumbnail') return;
if (p === 'chat') {
  const el = document.getElementById('chat-msgs-el');
if (el && currentChatUserId) {
  const key = [CU.id, currentChatUserId].sort().join('_');
  const msgHtml = renderMsgs(DB.messages()[key] || [], CU.id);
  // only touch the thread when a message actually arrived, otherwise
  // this rewrite flashed the whole conversation on every sync
  if (_paintChanged('c:msgs:' + key, msgHtml)) {
    el.innerHTML = msgHtml;
    el.scrollTop = el.scrollHeight;
  }
}
        updateChatSidebarPreviews();
          } else {
    renderC(p, true);
  }
});
  }
}

function cPageMobile(p, el) {
  document.querySelectorAll('#c-bottom-nav .bn-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');
  document.querySelectorAll('#c-sidebar .nav-item').forEach(n => { n.classList.toggle('active', n.dataset.page === p); });
  currentCreatorPage = p;
  _pushNav({ view: 'creator', page: p });

  if (p === 'new' && !activeManageProjectId) { wfStep = 0; selContent = ''; selFreelancerIds = []; newProjectDraft = {}; newProjectFiles = []; axProjectAudience = 'invite'; }
  if (p !== 'new') activeManageProjectId = null;

const _navT = _navTicket();
renderC(p);
if (supaClient && CU) {
  syncFromSupabase(CU).then(() => {
    // a newer nav click landed while this sync was in flight - drop the repaint
    if (_navStale(_navT) || currentCreatorPage !== p) return;
// These AI pages hold their own state (typed input, generated results)
// and read nothing from the synced project data, so a background
// repaint would only blink and wipe the user's work.
if (p === 'aisuggest' || p === 'analyzer' || p === 'thumbnail') return;
if (p === 'chat') {
      const el = document.getElementById('chat-msgs-el');
if (el && currentChatUserId) {
  const key = [CU.id, currentChatUserId].sort().join('_');
  const msgHtml = renderMsgs(DB.messages()[key] || [], CU.id);
  // only touch the thread when a message actually arrived, otherwise
  // this rewrite flashed the whole conversation on every sync
  if (_paintChanged('c:msgs:' + key, msgHtml)) {
    el.innerHTML = msgHtml;
    el.scrollTop = el.scrollHeight;
  }
}
        updateChatSidebarPreviews();
          } else {
    renderC(p, true);
  }
});
  }
}

function renderC(p, quiet) {
  const m = document.getElementById('c-main');
  if (!m) return;

  let html = null;
  if      (p === 'home')     html = cHome();
  else if (p === 'new')      html = cNew();
  else if (p === 'projects') html = cProjects();
  else if (p === 'chat')     html = cChat();
  else if (p === 'payment')  html = cPayment();
  else if (p === 'rate')     html = cRate();
  else if (p === 'profile')  html = cProfile();
  else if (p === 'browse')   html = cBrowseFreelancers();
  else if (p === 'managed')  html = cManagedEditing();
  if (html === null) return;

  // quiet = background repaint after a sync finished. If the freshly built
  // markup is identical to what is already on screen, writing innerHTML would
  // only cause a visible flash, so leave the DOM completely alone.
    const changed = _paintChanged('c:' + p, html);
if (quiet && !changed) { checkFProfileCompletion(); return; }

m.innerHTML = html;

  // Only a click-driven render animates. A background repaint must NOT restart
  // fadeIn - that restart from opacity:0 was the one-second blink after clicks.
  if (p !== 'chat' && !quiet) {
    m.classList.remove('fade-in'); void m.offsetWidth; m.classList.add('fade-in');
  }
  checkFProfileCompletion();
}

function manageProject(pid) {
  const p = DB.projects().find(x => x.id === pid);
  if (!p) return;
  activeManageProjectId = pid;
  selFreelancerIds = p.invited_freelancers || [];
  selFreelancerName = DB.users().find(u => u.id === p.freelancerId)?.name;
  selContent = p.contentType;

  if (p.status === 'open') {
  // Open project: show full details (files, invited editors, status) + Remove option
  document.getElementById('c-main').innerHTML = cProjectDetail(pid);
  return;
}
  if (p.status === 'ongoing' && !p.editedUploaded) wfStep = 5;
  else if (p.status === 'ongoing' && p.editedUploaded && !p.paid) wfStep = 7;
  else wfStep = 7;

  cPage('new', document.querySelector('[data-page="new"]'));
}

function cProjectDetail(pid) {
  const p = DB.projects().find(x => x.id === pid);
  if (!p) return '<div class="page-head"><h2>Project not found</h2></div>';

  const atts       = (DB.attachments() || []).filter(a => a.projectId === pid);
  const invited    = (p.invited_freelancers || []).map(id => DB.users().find(u => u.id === id)).filter(Boolean);
  const acceptedBy = p.freelancerId ? DB.users().find(u => u.id === p.freelancerId) : null;

  const statusBadge = `<span class="pstatus ${escapeHtml(statusClass(p.status))}">${escapeHtml(p.status === 'open' ? (p.openMarket ? (p.marketReady ? 'Open Market · Awaiting acceptance' : 'Preparing Open Market listing') : 'Waiting for acceptance') : statusLabel(p.status))}</span>`;
  const acceptedLine = acceptedBy
    ? `Accepted by <strong>${escapeHtml(acceptedBy.name)}</strong>`
    : 'Not accepted yet — waiting for an editor to accept';

  const filesHtml = atts.length
    ? atts.map(a => `
        <div class="info-row">
          <span>📎 ${escapeHtml(a.name || 'File')}${a.size ? ` <span style="color:var(--text-3);font-size:.75rem;">(${escapeHtml(fmtFileSize(a.size))})</span>` : ''}</span>
          ${a.file_url ? `<button class="btn btn-ghost btn-xs" data-app-click="${appEvent("openProjectFile", [String(pid), String(a.file_url ?? '')])}">Download</button>` : '<span style="color:var(--text-3);font-size:.75rem;">Uploaded</span>'}
        </div>`).join('')
    : '<div style="color:var(--text-3);font-size:.85rem;">No files uploaded.</div>';

  const invitedHtml = invited.length
    ? invited.map(f => `<span style="display:inline-block;background:var(--accent-soft);color:var(--accent);border-radius:99px;padding:3px 10px;font-size:.75rem;margin:2px 4px 2px 0;">${escapeHtml(f.name)}</span>`).join('')
    : (p.openMarket ? '<span class="ax-market-tag">Open Market · All eligible freelancers</span>' : '<span style="color:var(--text-3);font-size:.85rem;">No editors invited.</span>');

  return `
  <div class="page-head" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
    <div><h2>${escapeHtml(p.title)}</h2><p>Project details</p></div>
    ${statusBadge}
  </div>

  <div class="det-card" style="margin-bottom:16px;">
    <div class="info-row"><span class="key">Description</span><span>${escapeHtml(p.description || '—')}</span></div>
    <div class="info-row"><span class="key">Content Type</span><span>${escapeHtml(p.contentType || '—')}</span></div>
    <div class="info-row"><span class="key">Budget</span><span>₹${escapeHtml(fmt(p.budget || 0))}</span></div>
    <div class="info-row"><span class="key">Deadline</span><span>${escapeHtml(fmtDate(p.deadline))}</span></div>
    <div class="info-row"><span class="key">Posted On</span><span>${escapeHtml(fmtDate(p.createdAt))}</span></div>
    <div class="info-row"><span class="key">Status</span><span>${acceptedLine}</span></div>
  </div>

  <div class="section-title">${p.openMarket ? 'Open Market Distribution' : 'Invited Editors'}</div>
  <div class="det-card" style="margin-bottom:16px;">${invitedHtml}</div>

  <div class="section-title">Uploaded Files</div>
  <div class="det-card" style="margin-bottom:16px;">${filesHtml}</div>

<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;">
  <button class="btn btn-ghost" onclick="cPage('projects', document.querySelector('[data-page=projects]'))">← Back</button>
  <button class="btn btn-primary" data-app-click="${appEvent("cProjectEdit", [String(p.id ?? '')])}"> Edit Project</button>
  <button class="btn" style="background:#e5484d;color:#fff;margin-left:auto;" data-app-click="${appEvent("deleteProjectConfirm", [String(p.id ?? '')])}"> Remove Project</button>
</div>`;
}

async function openProjectFile(projectId, key) {
  try {
    if (!supaClient || !isS3Key(key)) throw new Error('Sign in to access secure source files.');
    const {data,error}=await supaClient.functions.invoke('project-media-v2',{
      body:{action:'download',projectId,kind:'source',fileKey:key}
    });
    if(error||!data?.downloadUrl)throw new Error('Project source access unavailable.');
    const target=validatedHttpUrl(data.downloadUrl);
    if(!target)throw new Error('Invalid signed URL.');
    window.open(target,'_blank','noopener,noreferrer');
  }catch(e){showToast(e.message||'Cannot open secure project source.','err','');}
}

function deleteProjectConfirm(pid) {
  const p = DB.projects().find(x => x.id === pid);
  if (!p) return;
  if (confirm(`"${p.title}" Do you want to remove the project?`)) deleteProject(pid);
}

// Delete only the parent row: its existing FK cascades attachment records atomically.
const axPendingProjectDeletes = new Set();
async function deleteProject(pid) {
  if (!supaClient || !CU?.id || CU.role !== 'creator') {
    showToast('Sign in as the project owner to remove it.', 'err', ''); return;
  }
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  const pendingKey = JSON.stringify([account, epoch, pid]);
  if (axPendingProjectDeletes.has(pendingKey)) return;
  axPendingProjectDeletes.add(pendingKey);
  try {
    const { data: auth, error: authError } = await supaClient.auth.getSession();
    if (!current()) return;
    if (authError || auth?.session?.user?.id !== account) throw Error('Sign in again before removing this project.');
    const { data, error } = await supaClient.from('projects').delete()
      .eq('id', pid).eq('creator_id', account).select('id').maybeSingle();
    if (!current()) return;
    if (error) throw error;
    if (data?.id !== pid) throw Error('Project was not removed. Refresh and check your access.');
    DB.saveProjects(DB.projects().filter(x => x.id !== pid));
    DB.saveAttachments((DB.attachments() || []).filter(a => a.projectId !== pid));
    showToast('Project removed.', 'ok', '🗑️');
    activeManageProjectId = null;
    cPage('projects', document.querySelector('[data-page="projects"]'));
  } catch (e) {
    if (current()) showToast('Delete failed: ' + (e?.message || 'Try again.'), 'err', '');
  } finally { axPendingProjectDeletes.delete(pendingKey); }
}
function cProjectEdit(pid) {
  const p = DB.projects().find(x => x.id === pid);
  if (!p) return;
  newProjectFiles = [];
  window._editRemoveAtts = [];

  document.getElementById('c-main').innerHTML = `
  <div class="page-head"><h2>Edit Project</h2><p>Update title, description, budget, deadline & files</p></div>
  <div class="fg"><label>Project Title</label><input id="ed-title" value="${escapeHtml(p.title || '')}" placeholder="Project title"/></div>
  <div class="fg"><label>Description</label><textarea id="ed-desc" placeholder="Describe what you need edited…">${escapeHtml(p.description || '')}</textarea></div>
  <div class="fg"><label>Budget (₹)</label><input id="ed-budget" type="number" min="1" value="${escapeHtml(p.budget || '')}"/></div>
  <div class="fg"><label>Deadline</label><input id="ed-deadline" type="date" value="${escapeHtml(p.deadline || '')}"/></div>

  <div class="section-title">Current Files</div>
  <div id="ed-existing-files" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;"></div>

  <div class="section-title">Add New Files</div>
  <label class="upload-area-lg" for="ed-file-input">
    <div class="upload-label">Click to add files</div>
    <div class="upload-sub">Videos, Images, Audio</div>
    <input type="file" id="ed-file-input" multiple accept="video/*,audio/*,image/*" style="display:none;" onchange="handleMultiFileUpload(this)"/>
  </label>
  <div id="file-list-preview" style="display:flex;flex-direction:column;gap:8px;margin-top:12px;"></div>

  <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px;">
    <button class="btn btn-ghost" data-app-click="${appEvent("manageProject", [String(pid ?? '')])}">Cancel</button>
    <button class="btn btn-primary" id="ed-save-btn" data-app-click="${appEvent("saveProjectEdit", [String(pid ?? '')])}">Save Changes</button>
  </div>`;

  renderEditExistingFiles(pid);
}

function renderEditExistingFiles(pid) {
  const box = document.getElementById('ed-existing-files');
  if (!box) return;
  const atts = (DB.attachments() || []).filter(a => a.projectId === pid);
  const removing = (window._editRemoveAtts || []).map(String);
  if (!atts.length) { box.innerHTML = '<div style="color:var(--text-3);font-size:.85rem;">No files uploaded.</div>'; return; }
  box.innerHTML = atts.map(a => {
    const marked = removing.includes(String(a.id));
    return `<div style="display:flex;align-items:center;justify-content:space-between;padding:10px;background:var(--surface);border:1px solid var(--glass-border);border-radius:var(--radius-sm);${escapeHtml(marked ? 'opacity:.5;' : '')}">
      <span style="${escapeHtml(marked ? 'text-decoration:line-through;' : '')}">📎 ${escapeHtml(a.name || 'File')}</span>
      <button class="btn btn-xs ${escapeHtml(marked ? 'btn-ghost' : 'btn-danger')}" style="border:none;" data-app-click="${appEvent("toggleRemoveAtt", [String(pid ?? ''), String(a.id ?? '')])}">${escapeHtml(marked ? 'Undo' : 'Remove')}</button>
    </div>`;
  }).join('');
}

function toggleRemoveAtt(pid, attId) {
  window._editRemoveAtts = window._editRemoveAtts || [];
  const i = window._editRemoveAtts.map(String).indexOf(String(attId));
  if (i === -1) window._editRemoveAtts.push(attId);
  else window._editRemoveAtts.splice(i, 1);
  renderEditExistingFiles(pid);
}

// Keep confirmed server changes and pending drafts separate during a partial save.
const axPendingProjectEdits = new Set();

// Whole rupees match the database integer column; reject truncation and overflow.
function axParseProjectBudget(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 && n <= 2147483647 ? n : null;
}
function axProjectToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = name => parts.find(p => p.type === name).value;
  return part('year') + '-' + part('month') + '-' + part('day');
}
function axValidProjectDeadline(value, previous = null, today = axProjectToday()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) return false;
  return value === previous || value >= today;
}

// Retain only confirmed upload keys for the same in-memory draft/account/project.
// Never delete an S3 object after an ambiguous database result.
const axEditUploadedKeys = new WeakMap();
async function axSaveEditAttachment(f, pid, account, epoch, editing) {
  const fields = 'id,project_id,file_name,file_url,file_type,file_size,duration';
  let pending = axEditUploadedKeys.get(f);
  const matches = pending && pending.pid === pid && pending.account === account && pending.epoch === epoch;
  if (!matches) {
    const key = await s3Upload(f.file, 'projects');
    if (!editing()) return null;
    if (typeof key !== 'string' || !key) throw Error('File upload not confirmed.');
    pending = { pid, account, epoch, key };
    axEditUploadedKeys.set(f, pending);
  } else {
    // A prior INSERT may have committed even when its response was lost.
    const { data: existing, error } = await supaClient.from('project_attachments')
      .select(fields).eq('project_id', pid).eq('creator_id', account)
      .eq('file_url', pending.key).maybeSingle();
    if (!editing()) return null;
    if (error) throw error;
    if (existing) {
      if (existing.id == null || existing.project_id !== pid || existing.file_url !== pending.key) throw Error('Attachment recovery not confirmed.');
      return existing;
    }
  }
  if (!editing()) return null;
  const { data: row, error } = await supaClient.from('project_attachments').insert({
    project_id: pid, creator_id: account, file_name: f.name, file_url: pending.key,
    file_type: f.type, file_size: f.size, duration: f.duration
  }).select(fields).single();
  if (error) throw error;
  if (row?.id == null || row.project_id !== pid || row.file_url !== pending.key) throw Error('Attachment save not confirmed.');
  return row;
}
async function saveProjectEdit(pid) {
  const p = DB.projects().find(x => x.id === pid);
  if (!p) return;
  if (!supaClient || !CU?.id || CU.role !== 'creator' || p.creatorId !== CU.id) {
    showToast('Sign in as the project owner to save changes.', 'err', ''); return;
  }
  const title    = (document.getElementById('ed-title').value || '').trim();
  const desc     = (document.getElementById('ed-desc').value || '').trim();
  const budget = axParseProjectBudget(document.getElementById('ed-budget').value);
  const deadline = document.getElementById('ed-deadline').value;
  if (budget === null) { showToast('Enter a positive whole-rupee budget.', 'err', ''); return; }
  if (!axValidProjectDeadline(deadline, p.deadline)) { showToast('Choose a valid deadline, today or later.', 'err', ''); return; }
  if (!title) { showToast('Title khaali nahi ho sakta', 'err', ''); return; }

  const btn = document.getElementById('ed-save-btn');
  if (!btn || btn.disabled) return;
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  const editing = () => current() && document.getElementById('ed-save-btn') === btn;
  const pendingKey = JSON.stringify([account, epoch, pid]);
  if (axPendingProjectEdits.has(pendingKey)) return;
  axPendingProjectEdits.add(pendingKey);
  const removeIds = [...new Set((window._editRemoveAtts || []).map(String))];
  const filesToAdd = [...newProjectFiles];
  let detailsSaved = false, phase = 'Project update';
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const { data: auth, error: authError } = await supaClient.auth.getSession();
    if (!editing()) return;
    if (authError || auth?.session?.user?.id !== account) throw Error('Sign in again to save changes.');
    const { data: updated, error: upErr } = await supaClient.from('projects')
      .update({ title, description: desc, budget, deadline })
      .eq('id', pid).eq('creator_id', account).select('id,title,description,budget,deadline').maybeSingle();
    if (!current()) return;
    if (upErr) throw upErr;
    if (updated?.id !== pid) throw Error('Project update not confirmed. Refresh and check your access.');
    detailsSaved = true;
    DB.saveProjects(DB.projects().map(x => x.id === pid ? {
      ...x, title: updated.title, description: updated.description, budget: updated.budget, deadline: updated.deadline
    } : x));

    // Save replacements first so failed uploads never remove the existing files.
    for (const f of filesToAdd) {
      if (!editing()) return;
      if (!newProjectFiles.includes(f)) continue;
      phase = 'Attachment upload/save (' + f.name + ')';
      const row = await axSaveEditAttachment(f, pid, account, epoch, editing);
      if (!current() || !row) return;
      const mapped = { id: row.id, projectId: row.project_id, name: row.file_name,
        file_url: row.file_url, type: row.file_type, size: row.file_size, duration: row.duration };
      DB.saveAttachments([...(DB.attachments() || []).filter(x => String(x.id) !== String(row.id)), mapped]);
      if (!editing()) return;
      // Do not submit already-confirmed files again on retry.
      newProjectFiles = newProjectFiles.filter(x => x !== f);
      axEditUploadedKeys.delete(f);
      renderFileListPreview();
      renderEditExistingFiles(pid);
    }

    for (const attId of removeIds) {
      if (!editing()) return;
      if (!(window._editRemoveAtts || []).some(x => String(x) === attId)) continue;
      phase = 'Attachment removal';
      const { data: removed, error } = await supaClient.from('project_attachments').delete()
        .eq('id', attId).eq('project_id', pid).eq('creator_id', account).select('id').maybeSingle();
      if (!current()) return;
      if (error) throw error;
      if (removed?.id == null || String(removed.id) !== attId) throw Error('Removal not confirmed. Refresh to check the current files.');
      DB.saveAttachments((DB.attachments() || []).filter(x => !(x.projectId === pid && String(x.id) === attId)));
      if (!editing()) return;
      window._editRemoveAtts = (window._editRemoveAtts || []).filter(x => String(x) !== attId);
      renderEditExistingFiles(pid);
    }

    if (!editing()) return;
    if (newProjectFiles.length || (window._editRemoveAtts || []).length) {
      showToast('Saved confirmed changes. Other changes are still pending; save again.', 'info', ''); return;
    }
    showToast('Project updated!', 'ok', '✅');
    manageProject(pid);
  } catch (e) {
    if (editing()) showToast((detailsSaved ? 'Project details saved. ' : '') + phase + ' failed: ' +
      (e?.message || 'Try again.') + (detailsSaved ? ' Confirmed changes are kept; check remaining files before retrying.' : ''), 'err', '');
  } finally {
    axPendingProjectEdits.delete(pendingKey);
    if (editing()) { btn.disabled = false; btn.textContent = 'Save Changes'; }
  }
}
function cHome() {
  const projs  = DB.projects().filter(p => p.creatorId === CU.id);
  const active = projs.filter(p => p.status === 'ongoing').length;
  const done   = projs.filter(p => p.status === 'completed').length;
  const recent = projs.slice(-4).reverse();

  // ── Freelancer preview row (Top 6, last 7 days) ──
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const allF = DB.users().filter(u => u.role === 'freelancer');
  const getFStats = fid => axFreelancerStats(fid);

  const sortedF = [...allF]
    .sort((a, b) => {
      const sa = getFStats(a.id), sb = getFStats(b.id);
      const scoreA = (sa.recentRated * 2) + sa.recentCount + (sa.avgRating * 0.5);
      const scoreB = (sb.recentRated * 2) + sb.recentCount + (sb.avgRating * 0.5);
      return scoreB - scoreA;
    })
    .slice(0, 6);

  const fRow = sortedF.length > 0 ? `
    <div style="margin-bottom:24px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <div>
          <span class="section-title" style="margin-bottom:0;">Top Freelancers</span>
          <span style="font-size:.7rem;color:var(--text-3);margin-left:8px;background:var(--accent-soft);color:var(--accent);padding:2px 8px;border-radius:99px;font-weight:600;">This Week</span>
        </div>
        <button onclick="cPage('browse',document.querySelector('[data-page=browse]'))" class="btn btn-ghost btn-xs" style="font-size:.75rem;">See All →</button>
      </div>
      <div style="background:var(--surface);border:1px solid var(--glass-border);border-radius:var(--radius-lg);padding:16px 14px;box-shadow:var(--shadow-sm);">
        <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;align-items:stretch;">
          ${sortedF.map(f => {
            const st = getFStats(f.id);
            const skills = (f.skills || []).slice(0, 2);
            const stars = st.avgRating > 0
              ? Array.from({ length: 5 }, (_, i) => `<span style="color:${escapeHtml(i < Math.round(st.avgRating) ? '#D97706' : 'rgba(0,0,0,0.13)')}">★</span>`).join('')
              : `<span style="font-size:.6rem;color:var(--text-3);">New</span>`;
            const photo = (f.photo_url || f.photourl)
              ? `<img src="${safeMediaUrl(f.photo_url || f.photourl)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" onerror="this.style.display='none'">`
              : `<span style="font-family:'Outfit',sans-serif;font-weight:700;font-size:1rem;color:#fff;">${escapeHtml((f.avatar || f.name.charAt(0)).toUpperCase())}</span>`;
            return `
            <div style="min-width:140px;max-width:140px;display:flex;flex-direction:column;align-items:center;text-align:center;padding:14px 10px 12px;border-radius:12px;background:var(--bg2);border:1px solid var(--glass-border);flex-shrink:0;gap:5px;transition:border-color .2s,box-shadow .2s;"
            onmouseover="this.style.borderColor='rgba(224,92,42,.3)';this.style.boxShadow='0 4px 14px rgba(224,92,42,.1)'"
            onmouseout="this.style.borderColor='var(--glass-border)';this.style.boxShadow='none'">
              <div style="width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;overflow:hidden;border:2px solid var(--glass-border-strong);flex-shrink:0;margin-bottom:2px;">
                ${photo}
              </div>
              <div style="font-family:'Outfit',sans-serif;font-weight:700;font-size:.78rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px;">${escapeHtml(f.name)}</div>
              <div style="font-size:.65rem;font-weight:600;color:var(--accent2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px;">${escapeHtml(f.profession || 'Video Editor')}</div>
              <div style="font-size:.65rem;line-height:1;">${stars}</div>
              <div style="font-size:.6rem;color:var(--text-3);">${escapeHtml(st.avgRating > 0 ? st.avgRating.toFixed(1) : 'New')} · ${escapeHtml(st.completedCount)} done</div>
              <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:3px;min-height:14px;">
                ${skills.map(s => `<span style="background:var(--accent2-soft);color:var(--accent2);border-radius:99px;font-size:.55rem;font-weight:600;padding:2px 6px;border:1px solid rgba(124,58,237,.15);">${escapeHtml(s)}</span>`).join('')}
              </div>
              <div style="display:flex;flex-direction:column;gap:5px;width:100%;margin-top:4px;">
                <button class="btn btn-outline-f btn-xs full-btn" style="font-size:.65rem;padding:5px 6px;" data-app-click="${appEvent("viewFreelancerPortfolio", [String(f.id ?? '')], { stop: true })}">Portfolio</button>
                <button class="btn btn-primary btn-xs full-btn" style="font-size:.65rem;padding:5px 6px;" data-app-click="${appEvent("openSendRequestModal", [String(f.id ?? ''), String(f.name ?? '')], { stop: true })}">Request →</button>
              </div>
            </div>`;
          }).join('')}
          <div style="min-width:52px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
            <button onclick="cPage('browse',document.querySelector('[data-page=browse]'))"
            style="width:40px;height:40px;border-radius:50%;background:var(--surface);border:1.5px solid rgba(224,92,42,.3);display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:var(--shadow-sm);transition:all .2s;flex-shrink:0;"
            onmouseover="this.style.background='var(--accent)';this.querySelector('svg').style.stroke='#fff'"
            onmouseout="this.style.background='var(--surface)';this.querySelector('svg').style.stroke='var(--accent)'">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="pointer-events:none;transition:stroke .2s;"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </div>
        </div>
      </div>
    </div>` : '';

  return `
  <div class="page-head"><h2>Dashboard</h2><p>Overview of your creator activity</p></div>
  <div class="cards-grid">
    <div class="mc a" style="cursor:pointer;" title="View ongoing projects" onclick="cPage('projects', document.querySelector('[data-page=projects]')); setTimeout(()=>filterProjects('ongoing'), 150)">
      <div class="label">Active Projects</div><div class="value">${escapeHtml(active)}</div><div class="sub">Currently ongoing</div>
    </div>
    <div class="mc g" style="cursor:pointer;" title="View completed projects" onclick="cPage('projects', document.querySelector('[data-page=projects]')); setTimeout(()=>filterProjects('completed'), 150)">
      <div class="label">Completed</div><div class="value">${escapeHtml(done)}</div><div class="sub">All time</div>
    </div>
    <div class="mc b" style="cursor:pointer;" title="View all projects" onclick="cPage('projects', document.querySelector('[data-page=projects]')); setTimeout(()=>filterProjects('all'), 150)">
      <div class="label">Total Projects</div><div class="value">${escapeHtml(projs.length)}</div><div class="sub">Ever posted</div>
    </div>
    <div class="mc p" style="cursor:pointer;background:linear-gradient(135deg,rgba(124,58,237,.1),rgba(29,78,216,.08));border:1.5px solid rgba(124,58,237,.25);position:relative;overflow:hidden;" onclick="cPage('browse',document.querySelector('[data-page=browse]'))">
      <div style="position:absolute;top:-18px;right:-18px;width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,rgba(124,58,237,.15),rgba(29,78,216,.1));pointer-events:none;"></div>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
        <div style="width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,var(--accent2),var(--blue));display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 2px 8px rgba(124,58,237,.3);">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </div>
        <div class="label" style="margin:0;color:var(--accent2);font-weight:600;">Browse Editors</div>
      </div>
      <div class="value" style="font-size:1rem;font-family:'DM Sans',sans-serif;font-weight:500;color:var(--text);">Find &amp; Hire</div>
      <div class="sub" style="color:var(--accent2);font-weight:500;margin-top:2px;">Top talent available →</div>
    </div>
  </div>${fRow}
  <div onclick="cPage('managed',document.querySelector('[data-page=managed]'))" style="cursor:pointer;display:flex;align-items:center;gap:14px;background:linear-gradient(135deg,rgba(224,92,42,.12),rgba(124,58,237,.1));border:1.5px solid rgba(224,92,42,.3);border-radius:var(--radius-lg);padding:16px 18px;margin-bottom:24px;">
    <div style="font-size:1.8rem;">🏆</div>
    <div style="flex:1;">
      <div style="font-family:'Outfit',sans-serif;font-weight:800;font-size:.95rem;color:var(--text);">Managed Editing <span style="font-size:.6rem;background:var(--accent);color:#fff;padding:2px 7px;border-radius:99px;vertical-align:middle;">PREMIUM</span></div>
      <div style="font-size:.78rem;color:var(--text-2);margin-top:2px;">Hand-picked verified pro editors. Unlock with Aalynex Premium — free for ${escapeHtml(premiumTrialDays())} days, then ₹${escapeHtml(premiumPrice())}/mo.</div>
    </div>
    <div style="font-weight:700;color:var(--accent);font-size:.85rem;white-space:nowrap;">Explore →</div>
  </div>
  <div class="section-title">Recent Projects</div>
  <div class="project-list">
    ${recent.length
      ? recent.map(p => `
        <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("manageProject", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">${escapeHtml(p.freelancerId ? 'Editor assigned' : 'Waiting for acceptance')} · ₹${escapeHtml(fmt(p.budget))}</div>
  </div>
            <div class="pstatus ${escapeHtml(statusClass(p.status))}">${escapeHtml(statusLabel(p.status))}</div>
          </div>`).join('')
      : '<div style="color:var(--text-3);font-size:.85rem;padding:16px 0;">No projects yet — post your first one!</div>'}
  </div>
  <div style="margin-top:20px;display:flex;gap:10px;flex-wrap:wrap;">
    <button class="btn btn-primary" onclick="activeManageProjectId=null; cPage('new',null)">+ Post New Project</button>
    <button class="btn btn-ghost" onclick="cPage('projects',null)">View All Projects &rarr;</button>
  </div>`;
}
async function viewFreelancerPortfolio(freelancerId) {
  document.getElementById('modal-title').textContent = 'Freelancer Portfolio';
  document.getElementById('modal-body').innerHTML = '<div style="padding:30px 10px;text-align:center;color:var(--text-3);font-size:.85rem;">Loading profile data...</div>';
  document.getElementById('modal-confirm').textContent = 'Close';
  document.getElementById('modal-confirm').onclick = () => { closeModal(); };
  document.getElementById('modal-bg').classList.add('show');

  if (!supaClient) {
    showToast('Database connection required to view portfolio.', 'err', '');
    closeModal();
    return;
  }

  try {
    const { data: profile, error } = await supaClient.from('profiles').select(AX_PROFILE_PUBLIC_FIELDS).eq('id', freelancerId).single();
    if (error || !profile) throw error;

    const photoHtml = profile.photo_url
      ? `<img src="${safeMediaUrl(profile.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
      : escapeHtml(profile.avatar || (profile.name || 'F').charAt(0).toUpperCase());

    const bio = profile.bio || 'Available for freelance video editing projects.';
    const skills = profile.skills || [];
    const links = profile.portfolio_links || {};
    const exp = profile.experience || [];

    // Public aggregate replaces every other creator's private completed project records.
    const publicStats = axFreelancerStats(freelancerId);
    const completedCount = publicStats.completedCount;
    const reviewsCount = publicStats.reviewsCount;
    const avgRating = publicStats.avgRating > 0 ? publicStats.avgRating.toFixed(1) : null;

    let html = `
      <div style="display:flex;flex-direction:column;gap:18px;">
        <div style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;">
          <div class="f-avatar" style="width:80px;height:80px;font-size:2rem;margin:0;${escapeHtml(profile.photo_url ? 'background:transparent;' : '')}">
            ${photoHtml}
          </div>
          <div>
            <div style="font-family:'Outfit',sans-serif;font-size:1.2rem;font-weight:700;color:var(--text);">${escapeHtml(profile.name)}</div>
            <div style="font-size:.85rem;color:var(--accent2);font-weight:500;">${escapeHtml(profile.profession || 'Editor')}</div>
          </div>
          <div style="color:var(--yellow);font-size:.8rem;display:flex;align-items:center;gap:6px;">
            ${avgRating
              ? Array.from({ length: 5 }, (_, i) => `<span style="color:${escapeHtml(i < Math.round(avgRating) ? 'var(--yellow)' : 'rgba(0,0,0,0.15)')}">&#9733;</span>`).join('')
              : `<span style="color:rgba(0,0,0,0.15)">&#9733;&#9733;&#9733;&#9733;&#9733;</span>`}
            <span style="color:var(--text-3);">${escapeHtml(avgRating ? `(${avgRating} • ${completedCount} Projects)` : `(New • ${completedCount} Projects)`)}</span>
          </div>
        </div>
        <div style="background:var(--bg2);padding:14px;border-radius:var(--radius-sm);border:1px solid var(--glass-border);">
          <div style="font-size:.7rem;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">About</div>
          <div style="font-size:.82rem;color:var(--text-2);line-height:1.5;">${escapeHtml(bio)}</div>
        </div>
        <div>
          <div style="font-size:.7rem;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;">Tools &amp; Skills</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">${skills.length > 0 ? skills.map(s => `<span class="tag pu" style="font-size:.72rem;padding:5px 12px;">${escapeHtml(s)}</span>`).join('') : '<span style="font-size:.8rem;color:var(--text-3);">No skills added</span>'}</div>
        </div>
        <div>
          <div style="font-size:.7rem;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;">Experience</div>
          <div style="display:flex;flex-direction:column;gap:10px;">${exp.length > 0 ? exp.map(e => `
            <div style="border-left:2px solid var(--accent-soft);padding-left:12px;">
              <div style="font-weight:600;font-size:.85rem;color:var(--text);">${escapeHtml(e.title)}</div>
              <div style="font-size:.75rem;color:var(--text-3);margin-top:2px;">${escapeHtml(e.company)} &middot; ${escapeHtml(e.duration)}</div>
            </div>`).join('') : '<span style="font-size:.8rem;color:var(--text-3);">No experience added</span>'}
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;border-top:1px solid var(--glass-border);padding-top:16px;">
          ${links.instagram ? `<a href="${safeUrl(links.instagram)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-xs" style="text-decoration:none;">Instagram</a>` : ''}
          ${links.youtube ? `<a href="${safeUrl(links.youtube)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-xs" style="text-decoration:none;">YouTube</a>` : ''}
          ${links.video_link ? `<a href="${safeUrl(links.video_link)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-xs" style="text-decoration:none;">Work Video</a>` : ''}
          ${profile.resume_shared_with_creators === true && axResumeObjectPath(profile.resume_url, profile.id) ? `<button type="button" class="btn btn-primary btn-xs" data-app-click="${appEvent("axOpenResume", [String(profile.id)])}">View Resume</button>` : ''}
        </div>
      </div>`;

    document.getElementById('modal-title').textContent = 'Freelancer Profile';
    document.getElementById('modal-body').innerHTML = html;

  } catch (e) {
    showToast('Failed to load portfolio details.', 'err', '');
    closeModal();
  }
}

// Eligibility comes from the account role, never the free-text profession.
function axIsEligibleFreelancer(profile) {
  return !!profile && !!profile.id &&
    String(profile.role || '').trim().toLowerCase() === 'freelancer' &&
    (!CU || String(profile.id) !== String(CU.id));
}
let axEligibleEditorIds = new Set();

function cNew() {
  const steps = ['Details', 'Content', 'Deadline', 'Upload Files', 'Freelancer', 'Chat', 'Review', 'Payment'];

  const stepper = steps.map((s, i) => `
    <div class="step">
      <div class="step-dot ${escapeHtml(wfStep === i ? 'active' : (wfStep > i ? 'done' : ''))}">
        ${escapeHtml(wfStep > i ? '✓' : (i + 1))}
      </div>${i < steps.length - 1 ? `<div class="step-line ${escapeHtml(wfStep > i ? 'done' : '')}"></div>` : ''}
    </div>`).join('');

  const html = `
    <div class="page-head"><h2>${escapeHtml(activeManageProjectId ? 'Manage Project' : 'Post a New Project')}</h2></div>
    <div class="wf-stepper">${stepper}</div>
    <div class="wf-body" id="wf-body"></div>`;

  setTimeout(async () => {
    const el = document.getElementById("wf-body");
    if (el) {
      el.innerHTML = await wfContent();
      if (wfStep === 3) renderFileListPreview();
      if (wfStep === 4 && axMarketRestoreFooterScroll) {
        axMarketRestoreFooterScroll = false;
        const footer = el.querySelector('.ax-market-publish-choice');
        if (footer) footer.scrollIntoView({block:'end'});
      }
    }
  }, 0);

  return html;
}

async function wfContent() {
  if (wfStep === 0) return `
    <h3>Project Details</h3>
    <div class="fg"><label>Project Title </label><input id="wf-title" value="${escapeHtml(newProjectDraft.title || '')}" placeholder="e.g. YouTube Vlog Edit – Travel Series EP5"/></div>
    <div class="fg"><label>Description</label><textarea id="wf-desc" placeholder="Describe what you need edited…">${escapeHtml(newProjectDraft.desc || '')}</textarea></div>
    <div class="fg"><label>Budget (₹) </label><input id="wf-budget" type="number" value="${escapeHtml(newProjectDraft.budget || '')}" placeholder="200" min="1"/></div>
    <button class="btn btn-primary" onclick="wfN()">Next &rarr;</button>`;

  if (wfStep === 1) return `
    <h3>Choose Content Type</h3>
    <div class="ct-list" style="margin-bottom:18px;">${['YouTube Long-form', 'Instagram Reel', 'YouTube Shorts', 'LinkedIn Video', 'Brand Video', 'Documentary', 'Podcast Edit']
      .map(t => `<div class="ct-pill${escapeHtml(t === selContent ? ' active' : '')}" data-app-click="${appEvent("selCT", [String(t ?? '')])}">${escapeHtml(t)}</div>`).join('')}</div>
    ${selContent ? `<div class="alert alert-s">Selected: <strong>${escapeHtml(selContent)}</strong></div>` : ''}
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button class="btn btn-ghost" onclick="wfB()">&larr; Back</button>
      <button class="btn btn-primary" onclick="wfN()">Next &rarr;</button>
    </div>`;

  if (wfStep === 2) return `
    <h3>Set Deadline &amp; Priority</h3>
    <div class="fg"><label>Deadline Date *</label><input type="date" id="wf-deadline" value="${escapeHtml(newProjectDraft.deadline || '')}" min="${escapeHtml(axProjectToday())}"/></div>
    <div class="fg"><label>Priority Level</label>
      <select id="wf-priority">
        <option ${escapeHtml(newProjectDraft.priority === 'Normal' ? 'selected' : '')}>Normal</option>
        <option ${escapeHtml(newProjectDraft.priority === 'Urgent (+20% budget)' ? 'selected' : '')}>Urgent (+20% budget)</option>
        <option ${escapeHtml(newProjectDraft.priority === 'Flexible' ? 'selected' : '')}>Flexible</option>
      </select>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button class="btn btn-ghost" onclick="wfB()">&larr; Back</button>
      <button class="btn btn-primary" onclick="wfN()">Next &rarr;</button>
    </div>`;

  if (wfStep === 3) return `
    <h3>Upload Project Files</h3>
    <p style="color:var(--text-3);font-size:.8rem;margin-bottom:14px;">Upload all videos, images, and music for this project. Editors will see this before accepting.</p>
    <label class="upload-area-lg" for="multi-file-input" id="multi-drop-zone">
      <div class="upload-icon">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="rgba(0,0,0,0.25)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
      </div>
      <div class="upload-label">Drag & drop files or click to select</div>
      <div class="upload-sub">Videos, Images, Audio</div>
      <input type="file" id="multi-file-input" multiple accept="video/*,audio/*,image/*" style="display:none;" onchange="handleMultiFileUpload(this)"/>
    </label>
    <div id="file-list-preview" style="display:flex;flex-direction:column;gap:8px;margin-top:12px;"></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;">
      <button class="btn btn-ghost" onclick="wfB()">&larr; Back</button>
      <button class="btn btn-primary" onclick="wfN()">Next &rarr;</button>
    </div>`;

  if (wfStep === 4) {
    // The role is the account type. A freelancer may list "Content Creator"
    // as a profession, which must not be mistaken for a creator account.
    let editors = [];
    let loadedFromServer = false;
    if (supaClient) {
      try {
        const { data, error } = await supaClient.from("profiles")
          .select(AX_PROFILE_PUBLIC_FIELDS).eq("role", "freelancer");
        if (!error && Array.isArray(data)) {
          editors = data;
          loadedFromServer = true;
        }
      } catch (e) {}
    }
    // Only fall back to the local cache when the server could not be read,
    // not when the server successfully reports no eligible freelancers.
    if (!loadedFromServer) editors = DB.users();
    editors = editors.filter(axIsEligibleFreelancer);
    axEligibleEditorIds = new Set(editors.map(f => String(f.id)));
    selFreelancerIds = selFreelancerIds.filter(id => axEligibleEditorIds.has(String(id)));

    const getFreelancerStats = fid => {
      const stats = axFreelancerStats(fid);
      return { completedCount: stats.completedCount, avgRating: stats.avgRating > 0 ? stats.avgRating.toFixed(1) : null };
    };

    return `
    <h3>Who can accept this project?</h3>
    <p style="color:var(--text-2);font-size:.82rem;margin:4px 0 12px;">Choose how you want to publish. You can invite selected editors or share the opportunity with the full freelancer marketplace.</p>
    <div class="ax-audience-mode" role="group" aria-label="Project audience">
      <button type="button" class="ax-audience-option ${axProjectAudience === 'invite' ? 'active' : ''}" aria-pressed="${axProjectAudience === 'invite'}" onclick="axSetProjectAudience('invite')">
        <span class="ax-audience-icon">◎</span><span class="ax-audience-content"><span class="ax-audience-label">Select Freelancers</span><span class="ax-audience-description">Choose who receives this private invitation. First selected editor to accept wins.</span></span>
      </button>
      <button type="button" class="ax-audience-option ${axProjectAudience === 'market' ? 'active' : ''}" aria-pressed="${axProjectAudience === 'market'}" onclick="axSetProjectAudience('market')">
        <span class="ax-audience-icon">⌁</span><span class="ax-audience-content"><span class="ax-audience-label">Open Market</span><span class="ax-audience-description">Publish to all eligible freelancers. First successful acceptance gets the project.</span></span>
      </button>
    </div>
    ${axProjectAudience === 'market' ? `<div class="ax-market-explainer"><span class="ax-audience-icon">✓</span><div><strong>Available to eligible freelancers</strong><p>After files upload, the project appears in eligible freelancers' Project Requests. First successful acceptance wins. Managed Editors follow existing Premium access rules. Once claimed, the listing closes.</p></div></div>` : ''}
    <div class="ax-invite-list" style="${axProjectAudience === 'market' ? 'display:none;' : ''}">
    <p style="color:var(--text-3);font-size:.8rem;margin-bottom:14px;">Select specific freelancer accounts. Their specialty may be any creative service. First invited editor to accept gets the job.</p>
    <div class="f-grid">
      ${(editors && editors.length > 0) ? editors.map(f => {
        const stats = getFreelancerStats(f.id);
        const ratingDisplay = stats.avgRating ? stats.avgRating : 'New';
        const starsHtml = stats.avgRating
          ? Array.from({ length: 5 }, (_, i) => `<span style="color:${escapeHtml(i < Math.round(stats.avgRating) ? 'var(--yellow)' : 'rgba(0,0,0,0.12)')}">&#9733;</span>`).join('')
          : `<span style="color:var(--text-3);font-size:.65rem;">No ratings yet</span>`;
        return `
        <div class="f-card${escapeHtml(selFreelancerIds.includes(f.id) ? ' sel' : '')}" data-app-click="${appEvent("selFL", [String(f.id ?? ''), String(f.name ?? '')])}">
          <div class="f-avatar" style="${escapeHtml(f.photo_url ? 'background:transparent;' : '')}">${f.photo_url ? `<img src="${safeMediaUrl(f.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">` : (escapeHtml(f.avatar || 'F'))}</div>
          <div class="f-name">${escapeHtml(f.name)}</div>
          <div class="stars">${starsHtml}</div>
          <div class="f-rate">${escapeHtml(ratingDisplay)} &middot; ${escapeHtml(stats.completedCount)} Projects</div>
          <div class="f-spec" style="font-weight:700;color:var(--accent2);">Freelancer</div>
          <div class="f-spec" style="font-size:.64rem;color:var(--text-3);">Specialty: ${escapeHtml(f.profession || 'Video Editor')}</div>
          <div style="margin-top:10px;">
            <button class="btn btn-outline-f btn-xs full-btn" data-app-click="${appEvent("viewFreelancerPortfolio", [String(f.id ?? '')], { stop: true })}">View Portfolio</button>
          </div>
        </div>`;
      }).join('') : `<div style="color:var(--text-3);font-size:.82rem;grid-column:1/-1;padding:16px 0;">No editors available.</div>`}
    </div><br/>
    ${selFreelancerIds.length > 0 ? `<div class="alert alert-s">Selected: <strong>${escapeHtml(selFreelancerIds.length)} Editors</strong></div>` : ''}
    </div>
    <!-- Repeat the audience choice beside Publish: long freelancer lists hide the first selector. -->
    <section class="ax-market-publish-choice" aria-label="Choose how to publish">
      <div class="ax-market-publish-heading">Where should this project go?</div>
      <div class="ax-market-publish-options" role="group" aria-label="Publishing audience">
        <button type="button" class="ax-market-publish-option ${axProjectAudience === 'invite' ? 'active' : ''}" aria-pressed="${axProjectAudience === 'invite'}" onclick="axSetProjectAudience('invite','footer')">
          <span class="ax-market-publish-name">Select Freelancers</span>
          <span class="ax-market-publish-desc">Send private invites to chosen editors</span>
        </button>
        <button type="button" class="ax-market-publish-option ${axProjectAudience === 'market' ? 'active' : ''}" aria-pressed="${axProjectAudience === 'market'}" onclick="axSetProjectAudience('market','footer')">
          <span class="ax-market-publish-name">Open Market</span>
          <span class="ax-market-publish-desc">All eligible freelancers · first to accept wins</span>
        </button>
      </div>
    </section>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button class="btn btn-ghost" onclick="wfB()">&larr; Back</button>
      <button class="btn btn-primary" onclick="wfN()">${axProjectAudience === 'market' ? 'Publish to Open Market' : 'Send Requests &amp; Post'} &rarr;</button>
    </div>`;
  }

  const proj = DB.projects().find(x => x.id === activeManageProjectId);
  const flId = proj ? proj.freelancerId : null;
  const isCompleted = proj ? (proj.status === 'completed' || proj.paid) : false;

  if (wfStep === 5) {
    // Subscribe to realtime for this chat
    setTimeout(async () => {
      if (flId && supaClient) {
        const convId = await getOrCreateConversation(CU.id, flId);
        if (convId) await subscribeToConversation(convId, flId);
      }
    });
    return `
    <h3>Chat with ${escapeHtml(selFreelancerName || 'Editor')}</h3>
    ${buildChat(CU.id, flId || '')}
    ${!isCompleted ? `
    <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;">

    </div>` : ''}`;
  }

  if (wfStep === 6) {
    if (proj && !proj.editedUploaded) {
      return `
        <h3>Receive & Review Edited Video</h3>
        <div class="alert alert-i">Waiting for <strong>${escapeHtml(selFreelancerName || 'Your editor')}</strong> to upload the final edited video. You will be notified in chat once it's ready.</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button class="btn btn-ghost" onclick="wfB()">&larr; Back</button>
        </div>`;
    }
    return `
      <h3>Receive &amp; Review Edited Video</h3>
      <div class="alert alert-s"><strong>${escapeHtml(selFreelancerName || 'Your editor')}</strong> has uploaded the edited video! The original remains locked until server-verified payment. Ask your editor for a separate watermarked preview before approval.</div>
      <div style="background:var(--bg2);border:1px solid var(--glass-border);border-radius:var(--radius);padding:16px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
          <div style="font-size:1.8rem;">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="15" height="13" rx="2"/><polygon points="22 7 17 10 22 13 22 7"/></svg>
          </div>
          <div>
            <div style="font-weight:500;font-size:.88rem;color:var(--text);">Final_Delivered_Video</div>
            <div style="color:var(--text-3);font-size:.75rem;">Requires Payment to Download</div>
          </div>
          <span style="margin-left:auto;font-size:.75rem;color:var(--text-3);">Original locked until verified payment</span>
        </div>
        <div class="pb"><div class="pf" style="width:100%;"></div></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn btn-primary" onclick="wfN()">Approve &amp; Pay &rarr;</button>
      </div>`;
  }

  if (wfStep === 7) {
    const p = DB.projects().find(x => x.id === activeManageProjectId);
    const budget = p ? p.budget : 0;
    const fee = Math.round(budget * 0.03);
    const total = budget + fee;
    const eName = selFreelancerName || (p ? DB.users().find(u => u.id === p.freelancerId)?.name : 'Editor');
    const cType = selContent || (p ? p.contentType : 'Video');

    const showPayment = p && p.editedUploaded && !p.paid;
    const showRating  = p && p.paid && (!p.rating || p.rating === 0);
    const showDone    = p && p.paid && p.rating > 0;

    if (showDone) {
      return `
  <h3>Project Complete</h3>
  <div class="alert alert-s" style="margin-bottom:16px;display:flex;align-items:center;gap:10px;">
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="var(--green)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
    Payment verified. Your final video is ready to download!
  </div>
  <div style="background:linear-gradient(135deg,rgba(224,92,42,.06),rgba(124,58,237,.05));border:1px solid rgba(224,92,42,.2);border-radius:var(--radius);padding:20px 22px;margin-bottom:16px;text-align:center;">
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:8px;">
      <div style="width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;flex-shrink:0;">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>
      </div>
      <div style="font-family:Outfit,sans-serif;font-size:1.15rem;font-weight:700;color:var(--text);letter-spacing:-.3px;">Your video is ready.</div>
    </div>
    <div style="font-size:.85rem;color:var(--text-2);line-height:1.75;max-width:420px;margin:0 auto 16px;">
      The final edited video is now available in your <strong style="color:var(--accent)">Messages</strong> section.
      Head over to the chat to download your finished project.
      Thank you for trusting <strong style="color:var(--accent)">Aalynex</strong> — we hope the result exceeds your expectations.
    </div>
    <button class="btn btn-primary" onclick="cPage('chat', null)" style="border-radius:999px;padding:10px 26px;display:inline-flex;align-items:center;gap:8px;">
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      Go to Chat &amp; Download
    </button>
  </div>
  <div class="det-card">
    <div class="info-row"><span class="key">Editor</span><span>${escapeHtml(eName)}</span></div>
    <div class="info-row"><span class="key">Your Rating</span><span>${escapeHtml('★'.repeat(p.rating))}${escapeHtml('☆'.repeat(5 - p.rating))}</span></div>
    ${p.review ? `<div class="info-row"><span class="key">Your Review</span><span style="font-style:italic;">"${escapeHtml(p.review)}"</span></div>` : ''}
  </div>`;
    }

    return `
    <h3>${escapeHtml(showPayment ? 'Complete Payment' : '')}${escapeHtml(showPayment && showRating ? ' & ' : '')}${escapeHtml(showRating ? 'Rate Editor' : '')}</h3>
    <div class="two-col">
      ${showPayment ? `
      <div>
        <div class="section-title">Payment Summary</div>
        <div class="det-card" style="margin-bottom:14px;">
          <div class="info-row"><span class="key">Editor</span><span>${escapeHtml(eName)}</span></div>
          <div class="info-row"><span class="key">Content Type</span><span>${escapeHtml(cType)}</span></div>
          <div class="info-row"><span class="key">Base Amount</span><span id="pay-base">₹${escapeHtml(fmt(budget))}</span></div>
          <div class="info-row"><span class="key">Transaction Charge (3%)</span><span id="pay-fee">₹${escapeHtml(fmt(fee))}</span></div>
          <div class="info-row" style="font-weight:600;"><span style="color:var(--accent);">Total</span><span id="pay-total" style="color:var(--accent);">₹${escapeHtml(fmt(total))}</span></div>
        </div>
        <div class="fg"><label>Payment Method</label>
          <select><option>UPI</option><option>Net Banking</option><option>Credit/Debit Card</option><option>Wallet</option></select>
        </div>
        <button class="btn btn-green-btn full-btn" onclick="completePayment()">Pay Now &rarr;</button>
      </div>` : ''}
      ${showRating ? `
      <div>
        <div class="section-title">Rate ${escapeHtml(eName)}</div>
        <div class="det-card">
          <p style="margin-bottom:10px;">How was your experience? (Optional — download does not require a rating.)</p>
          <div class="star-rating" id="sr1">${[1, 2, 3, 4, 5].map(n => `<span data-app-click="${appEvent("rateStar", ["sr1", n])}">&#9733;</span>`).join('')}</div>
          <div class="fg" style="margin-top:10px;"><label>Write a Review</label><input id="review-text" placeholder="Amazing work, delivered on time!"/></div>
          <button class="btn btn-primary full-btn" onclick="submitReview()">Submit Review</button>
          <button class="btn btn-ghost full-btn" style="margin-top:8px;" data-app-click="${appEvent("downloadEditedVideo", [String(p.id ?? '')])}">⬇ Download Final Video</button>
        </div>
      </div>` : ''}
      ${!showPayment && !showRating && !showDone ? `
      <div style="grid-column:1/-1;">
        <div class="alert alert-i">Waiting for the editor to upload the final video before payment.</div>
      </div>` : ''}
    </div>`;
  }

  return '';
}

async function downloadEditedVideo(projectId) {
  const p = DB.projects().find(x => x.id === projectId);
  if (!p) return;
  if (!p.paid) {
    showToast('Server-verified payment is required before downloading.', 'err', '');
  } else {
    if (!supaClient) {showToast('Sign in required.', 'err', '');return;}
    const {data:verified,error:verifyErr}=await supaClient.functions.invoke('project-media-v2',
      {body:{action:'payment_status',projectId}});
    if (verifyErr || !verified?.downloadUnlocked) {
      showToast('Payment verification pending. Do not pay twice; contact support if already charged.','err','');
      return;
    }
    const key = [p.creatorId, p.freelancerId].sort().join('_');
    const vids = (DB.messages()[key] || []).filter(m => m.file_url && String(m.from) === String(p.freelancerId) &&
      /^Final Delivery/.test(String(m.text||'')));
    const scoped = vids.filter(m => String(m.file_url).includes(`/projects/${projectId}/`));
    // A legacy final must have an exact server-confirmed per-message project link.
    // Never infer a paid original from merely sharing the same creator/editor.
    const resolved=[];
    for(const m of vids){
      if(String(m.file_url).includes(`/projects/${projectId}/`)){resolved.push(m);continue;}
      if(typeof axGetConfirmedLegacyLink==='function'){
        const link=await axGetConfirmedLegacyLink(m.id);
        if(link&&String(link.projectId)===String(projectId))resolved.push(m);
      }
    }
    const finalMsg = resolved.length?resolved[resolved.length-1]:null;
    if (!finalMsg) { showToast('Final file needs verified project association. Contact support; do not pay again.', 'err', ''); return; }
    let url = null;
    try {
      const {data:sign,error:signError}=await supaClient.functions.invoke('project-media-v2',{
        body:{action:'download',projectId,kind:'final',fileKey:finalMsg.file_url,messageId:finalMsg.id}
      });
      if(signError||!sign?.downloadUrl)throw new Error('Original is not authorized.');
      url=sign.downloadUrl;
    }catch(e){showToast(e.message||'Secure download refused.','err','');return;}
    if (!url) { showToast('Video link load nahi hua, dobara try karo.', 'err', ''); return; }
    showToast('✅ Download started', 'ok', '');
    const a = document.createElement('a');
    const target = validatedHttpUrl(url);
    if (!target) { showToast('Invalid video link.', 'err'); return; }
    a.href = target; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.download = String(finalMsg.text || 'final-video').replace(/[^a-zA-Z0-9.-]/g, '_');
    document.body.appendChild(a); a.click(); a.remove();
  }
}
function wfN() {
  if (wfStep === 0) {
    const t = document.getElementById('wf-title')?.value?.trim();
    const b = document.getElementById('wf-budget')?.value;
    const desc = document.getElementById('wf-desc')?.value || '';
    if (!t) { showToast('Please enter a project title', 'err', ''); return; }
    const amount = axParseProjectBudget(b);
    if (amount === null) { showToast('Enter a positive whole-rupee budget.', 'err', ''); return; }

    newProjectDraft.title = t;
    newProjectDraft.budget = amount;
    newProjectDraft.desc = desc;
  }

  if (wfStep === 1 && !selContent) { showToast('Please select a content type', 'err', ''); return; }

  if (wfStep === 2) {
    const deadlineVal = document.getElementById('wf-deadline')?.value;
    const priorityVal = document.getElementById('wf-priority')?.value || 'Normal';
    if (!axValidProjectDeadline(deadlineVal)) { showToast('Choose a valid deadline, today or later.', 'err', ''); return; }

    newProjectDraft.deadline = deadlineVal;
    newProjectDraft.priority = priorityVal;
  }

  // Upload Step (3) -> Just moves forward.

  if (wfStep === 4) { // Choose Editors Step
    if (axParseProjectBudget(newProjectDraft.budget) === null || !axValidProjectDeadline(newProjectDraft.deadline)) { showToast('Check the budget and deadline before posting.', 'err', ''); return; }
    const postingToMarket = axProjectAudience === 'market';
    if (postingToMarket && !supaClient) {
      showToast('Connect to Aalynex to publish to Open Market.', 'err', '');
      return;
    }
    if (!postingToMarket && (!selFreelancerIds.length || !selFreelancerIds.every(id => axEligibleEditorIds.has(String(id))))) {
      showToast('Select a valid freelancer account', 'err', '');
      return;
    }

    // ── DUPLICATE-SUBMIT GUARD ──
    if (_wfPosting) return;
    _wfPosting = true;

    // Disable the real post button immediately so the user sees feedback
    const postBtn = document.querySelector('#wf-body .btn-primary');
    if (postBtn) { postBtn.disabled = true; postBtn.textContent = 'Posting…'; }

    const newP = {
      id: pid(), creatorId: CU.id,
      title: newProjectDraft.title,
      description: newProjectDraft.desc,
      budget: newProjectDraft.budget,
      contentType: selContent,
      deadline: newProjectDraft.deadline,
      priority: newProjectDraft.priority,
      freelancerId: null,
      invited_freelancers: postingToMarket ? [] : selFreelancerIds, openMarket: postingToMarket,
      marketReady: postingToMarket && newProjectFiles.length === 0,
      status: 'open', rawShared: true, // Auto rawShared!
      editedUploaded: false, paid: false, rating: 0, review: '', createdAt: Date.now()
    };

    const projs = DB.projects(); projs.push(newP); DB.saveProjects(projs);

    // Attachments tracking
    const newAttachments = newProjectFiles.map(f => ({
      id: uid(), projectId: newP.id, name: f.name, type: f.type, size: f.size, duration: f.duration
    }));
    const atts = DB.attachments() || [];
    DB.saveAttachments([...atts, ...newAttachments]);

    if (supaClient) {
      supaClient.from('projects').insert({
        id: newP.id, creator_id: CU.id, freelancer_id: null,
        invited_freelancers: postingToMarket ? [] : selFreelancerIds,
        open_market: postingToMarket,
        market_ready: postingToMarket && newProjectFiles.length === 0,
        title: newP.title,
        description: newP.description,
        budget: newP.budget,
        content_type: newP.contentType,
        deadline: newP.deadline,
        priority: newP.priority,
        status: 'open',
        raw_shared: true, edited_uploaded: false, paid: false
      }).then(async ({ error }) => {
        if (error) {
          showToast('DB Error: ' + error.message, 'err', '');
          const revertedProjs = DB.projects().filter(x => x.id !== newP.id);
          DB.saveProjects(revertedProjs);
          _wfPosting = false;
          const postBtnErr = document.querySelector('#wf-body .btn-primary');
          if (postBtnErr) { postBtnErr.disabled = false; postBtnErr.textContent = 'Send Requests & Post →'; }
        } else {
          const newProjectFiles_copy = [...newProjectFiles];

          if (newProjectFiles_copy.length === 0) {
            // No files to upload — market is published atomically with creation.
            if (!postingToMarket) for (const fid of selFreelancerIds) sendProjectNotificationEmail(fid, newP.title, newP.budget, newP.deadline, newP.contentType, newP.id);
            showToast(postingToMarket ? 'Published to Open Market!' : 'Project Requests Sent! Waiting for a freelancer.', 'ok', '');
            activeManageProjectId = null;
            newProjectFiles = [];
            _wfPosting = false;
            cPage('projects', document.querySelector('[data-page=projects]'));
            return;
          }

          // Show uploading state and wait for every file before finishing
          showToast('Uploading files, please wait…', 'info', '');

          let failedFile = null;
          for (const f of newProjectFiles_copy) {
            try {
              const s3Key = await s3Upload(f.file, 'projects');
              const { error: attErr } = await supaClient.from('project_attachments').insert({
                project_id: newP.id,
                creator_id: CU.id,
                file_name: f.name,
                file_url: s3Key,
                file_type: f.type,
                file_size: f.size,
                duration: f.duration
              });
              if (attErr) throw attErr;
            } catch (e) {
              failedFile = f.name;
              break;
            }
          }

          if (failedFile) {
            // At least one file failed — rollback the whole project so the
            // freelancer never sees a project with missing attachments.
            showToast('File upload failed: ' + failedFile + '. Please try again.', 'err', '');
            try { await supaClient.from('projects').delete().eq('id', newP.id); } catch (e) {}
            const revertedProjs = DB.projects().filter(x => x.id !== newP.id);
            DB.saveProjects(revertedProjs);
            const revertedAtts = (DB.attachments() || []).filter(a => a.projectId !== newP.id);
            DB.saveAttachments(revertedAtts);
            _wfPosting = false;
            const postBtnFail = document.querySelector('#wf-body .btn-primary');
            if (postBtnFail) { postBtnFail.disabled = false; postBtnFail.textContent = 'Send Requests & Post →'; }
            // newProjectFiles is intentionally NOT cleared so the user can retry
          } else {
            // Only publish to everyone AFTER all source files and database records exist.
            if (postingToMarket) {
              const {data: published, error: publishErr} = await supaClient.from('projects')
                .update({market_ready: true}).eq('id', newP.id)
                .eq('creator_id', CU.id).eq('open_market', true).eq('status', 'open')
                .select('id').maybeSingle();
              if (publishErr || !published) {
                showToast('Files uploaded but Open Market publishing failed. The project is not public; please contact support.', 'err', '');
                _wfPosting = false;
                return;
              }
              const saved = DB.projects();
              const record = saved.find(p => p.id === newP.id);
              if (record) { record.marketReady = true; DB.saveProjects(saved); }
            }
            showToast(postingToMarket ? 'Published to Open Market!' : 'Project Requests Sent! Waiting for a freelancer.', 'ok', '');
            for (const fid of (postingToMarket ? [] : selFreelancerIds)) {
              sendProjectNotificationEmail(
                fid, newP.title, newP.budget, newP.deadline, newP.contentType, newP.id
              );
            }
            activeManageProjectId = null;
            newProjectFiles = [];
            _wfPosting = false;
            cPage('projects', document.querySelector('[data-page=projects]'));
          }
        }
      });
      return;
    }

    // Local (no supaClient) path
    showToast('Project Requests Sent locally.', 'ok', '');
    activeManageProjectId = null;
    newProjectFiles = [];
    _wfPosting = false;
    cPage('projects', document.querySelector('[data-page="projects"]'));
    return;
  }

  if (wfStep === 5) { // Chat
    const p = DB.projects().find(x => x.id === activeManageProjectId);
    if (p && p.editedUploaded) wfStep = 6;
  } else {
    wfStep = Math.min(wfStep + 1, 7);
  }

  document.getElementById('c-main').innerHTML = cNew();

  if (wfStep === 7) {
    setTimeout(() => {
      const p = DB.projects().find(x => x.id === activeManageProjectId);
      if (!p) return;
      const fee = Math.round(p.budget * 0.03);
      document.getElementById('pay-base').textContent = '₹' + fmt(p.budget);
      document.getElementById('pay-fee').textContent = '₹' + fmt(fee);
      document.getElementById('pay-total').textContent = '₹' + fmt(p.budget + fee);
    }, 50);
  }
}

function wfB() {
  if (wfStep === 6) {
    wfStep = 5;
  } else {
    wfStep = Math.max(wfStep - 1, 0);
  }
  document.getElementById('c-main').innerHTML = cNew();
}
function selCT(t) { selContent = t; document.getElementById('c-main').innerHTML = cNew(); }

function selFL(id, name) {
  if (!axEligibleEditorIds.has(String(id))) {
    showToast('Only freelancer accounts can receive project requests', 'err', '');
    return;
  }
  if (selFreelancerIds.includes(id)) {
    selFreelancerIds = selFreelancerIds.filter(x => x !== id);
  } else {
    selFreelancerIds.push(id);
  }
  document.getElementById('c-main').innerHTML = cNew();
}

function cProjects() {
  const projs = DB.projects().filter(p => p.creatorId === CU.id);
  return `
  <div class="page-head"><h2>My Projects</h2><p>All ${escapeHtml(projs.length)} projects you've posted</p></div>
  <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
    ${['All', 'Open', 'Ongoing', 'Completed'].map(f => `<button class="btn btn-ghost btn-sm" data-app-click="${appEvent("filterProjects", [String(f.toLowerCase() ?? '')])}">${escapeHtml(f)}</button>`).join('')}
  </div>
  <div class="project-list" id="proj-list">
    ${projs.length
      ? projs.slice().reverse().map(p => `
        <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("manageProject", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">₹${escapeHtml(fmt(p.budget))} · Due ${escapeHtml(fmtDate(p.deadline))} · ${escapeHtml(p.contentType)}</div>
  </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
              <div class="pstatus ${escapeHtml(statusClass(p.status))}">
                ${escapeHtml(p.status === 'open' ? (p.openMarket ? (p.marketReady ? 'Open Market' : 'Preparing listing') : 'Waiting') : statusLabel(p.status))}
              </div>
              ${p.status !== 'open' ? `<button class="btn btn-primary btn-xs">Manage</button>` : ''}
            </div>
          </div>`).join('')
      : '<div style="color:var(--text-3);font-size:.85rem;padding:20px 0;text-align:center;">No projects yet. <a style="color:var(--accent);cursor:pointer;" onclick="cPage(\'new\',null)">Post your first →</a></div>'}
  </div>`;
}

function filterProjects(f) {
  const projs    = DB.projects().filter(p => p.creatorId === CU.id);
  const filtered = f === 'all' ? projs : projs.filter(p => p.status === f);
  document.getElementById('proj-list').innerHTML = filtered.length
    ? filtered.slice().reverse().map(p => `
      <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("manageProject", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">₹${escapeHtml(fmt(p.budget))} · ${escapeHtml(p.contentType)}</div>
  </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
            <div class="pstatus ${escapeHtml(statusClass(p.status))}">${escapeHtml(p.status === 'open' ? '🔒 Waiting' : statusLabel(p.status))}</div>
            ${p.status !== 'open' ? `<button class="btn btn-primary btn-xs">Manage</button>` : ''}
          </div>
        </div>`).join('')
    : '<div style="color:var(--text-3);font-size:.85rem;padding:20px 0;">No projects in this category.</div>';
}

function cChat() {
  const myProjects = DB.projects().filter(p => (p.creatorId === CU.id || p.freelancerId === CU.id) && p.status !== 'open');
  const relatedUserIds = [...new Set(myProjects.map(p => p.creatorId === CU.id ? p.freelancerId : p.creatorId).filter(id => id))];

  let defaultOther = currentChatUserId;
  if (!defaultOther || !relatedUserIds.includes(defaultOther)) {
    defaultOther = relatedUserIds[0] || '';
  }
  currentChatUserId = defaultOther;

  setTimeout(async () => {
    if (defaultOther && supaClient) {
      const convId = await getOrCreateConversation(CU.id, defaultOther);
      if (convId) await subscribeToConversation(convId, defaultOther);
    }
  });

  return `<div class="page-head"><h2>Messages</h2><p>Chat with your editors</p></div>${buildChat(CU.id, defaultOther)}`;
}

function cPayment() {
  const projs   = DB.projects().filter(p => p.creatorId === CU.id);
  const paid    = projs.filter(p => p.paid).reduce((s, p) => s + p.budget, 0);
  const pending = projs.filter(p => !p.paid && (p.status === 'completed' || p.editedUploaded)).reduce((s, p) => s + p.budget, 0);
  return `
  <div class="page-head"><h2>Payments</h2><p>Track every project payment in one place</p></div>
  <div class="cards-grid">
    <div class="mc a"><div class="label">Pending</div><div class="value">&#8377;${escapeHtml(fmt(pending))}</div></div>
    <div class="mc g"><div class="label">Total Paid</div><div class="value">&#8377;${escapeHtml(fmt(paid))}</div></div>
    <div class="mc"><div class="label">Projects</div><div class="value">${escapeHtml(projs.length)}</div></div>
  </div>
  <div class="section-title">Transactions</div>
  <div class="project-list">
    ${projs.length
      ? projs.map(p => {
          const f = DB.users().find(u => u.id === p.freelancerId);
          const payable = !p.paid && (p.status === 'completed' || p.editedUploaded);
          return `
          <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("cViewPayment", [String(p.id ?? '')])}">
            <div class="pico pico-pay"><svg class="pico-icon pico-wallet" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg></div>
            <div class="pinfo"><div class="ptitle">${escapeHtml(p.title)}</div><div class="pmeta">&#8377;${escapeHtml(fmt(p.budget))} &#183; ${escapeHtml(f ? f.name : 'No editor yet')} &#183; ${escapeHtml(fmtDate(p.createdAt))}</div></div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
              <div class="pstatus ${escapeHtml(p.paid ? 's-co' : 's-pe')}">${escapeHtml(p.paid ? 'Paid' : 'Pending')}</div>
              ${payable ? `<button class="btn btn-green-btn btn-xs" data-app-click="${appEvent("manageProject", [String(p.id ?? '')], { stop: true })}">Pay Now</button>` : ''}
            </div>
          </div>`; }).join('')
      : '<div style="color:var(--text-3);font-size:.85rem;padding:20px 0;">No transactions yet.</div>'}
  </div>`;
}
function cViewPayment(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p) return;
  const f = DB.users().find(u => u.id === p.freelancerId);
  const payable = !p.paid && (p.status === 'completed' || p.editedUploaded);
  const rating = (p.rating && p.rating > 0) ? ('&#9733;'.repeat(p.rating) + '&#9734;'.repeat(5 - p.rating)) : 'Not rated yet';
  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div class="info-row"><span class="key">Payment Status</span><span style="color:${escapeHtml(p.paid ? 'var(--green)' : 'var(--yellow)')};font-weight:600;">${escapeHtml(p.paid ? 'Paid' : 'Pending')}</span></div>
      <div class="info-row"><span class="key">Amount</span><span style="font-weight:600;">&#8377;${escapeHtml(fmt(p.budget))}</span></div>
      <div class="info-row"><span class="key">Editor / Payee</span><span>${escapeHtml(f ? f.name : 'Not assigned')}</span></div>
      <div class="info-row"><span class="key">Content Type</span><span>${escapeHtml(p.contentType || '-')}</span></div>
      <div class="info-row"><span class="key">Deadline</span><span>${escapeHtml(p.deadline ? fmtDate(p.deadline) : '-')}</span></div>
      <div class="info-row"><span class="key">Priority</span><span>${escapeHtml(p.priority || 'Normal')}</span></div>
      <div class="info-row"><span class="key">Project Status</span><span>${escapeHtml(statusLabel(p.status))}</span></div>
      <div class="info-row"><span class="key">Final Video</span><span>${escapeHtml(p.editedUploaded ? 'Uploaded' : 'Not uploaded yet')}</span></div>
      <div class="info-row"><span class="key">Your Rating</span><span>${rating}</span></div>
      <div class="info-row"><span class="key">Created</span><span>${escapeHtml(fmtDate(p.createdAt))}</span></div>
      ${p.description ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--glass-border);font-size:.85rem;color:var(--text-2);line-height:1.6;">${escapeHtml(p.description)}</div>` : ''}
      ${!p.paid ? `<div class="alert alert-i" style="margin-top:12px;">${escapeHtml(payable ? 'This project is ready for payment. Click \'Pay Now\' to pay ₹' + fmt(p.budget) + ' to ' + (f ? f.name : 'the editor') + '.' : 'Payment unlocks once the editor uploads the final video.')}</div>` : ''}
    </div>`;
  showModal(p.title, bodyHtml, () => { if (payable) manageProject(p.id); });
  document.getElementById('modal-confirm').textContent = payable ? 'Pay Now' : 'Close';
}

// One shared confirmed-save path for both review screens. Do not mark a review
// saved until the server returns its exact values (or an exact read-back).
const axReviewInFlight = new Set();
async function axSubmitProjectReview(pid,rating,review) {
  if(!Number.isInteger(rating)||rating<1||rating>5||typeof review!=='string'){
    showToast('Choose 1 to 5 stars first.','err','');return false;
  }
  if(!supaClient||!CU?.id||CU.role!=='creator'){
    showToast('Sign in as the creator to rate the editor.','err','');return false;
  }
  const owner=CU.id,epoch=window._accountSessionEpoch;
  const owns=()=>CU?.id===owner&&CU.role==='creator'&&window._accountSessionEpoch===epoch;
  const p=DB.projects().find(x=>x.id===pid);
  if(!p||p.creatorId!==owner||!p.freelancerId||p.freelancerId===owner||p.paid!==true||p.status!=='completed'){
    showToast('Only the creator of a paid completed project can submit a rating.','err','');return false;
  }
  const lock=JSON.stringify([owner,epoch,pid]);
  if(axReviewInFlight.has(lock))return false;
  axReviewInFlight.add(lock);
  const columns='id,creator_id,freelancer_id,status,paid,rating,review';
  const matches=r=>r?.id===pid&&r.creator_id===owner&&r.freelancer_id===p.freelancerId&&
    r.status==='completed'&&r.paid===true&&r.rating===rating&&(r.review||'')===review;
  try{
    const {data:auth,error:ae}=await supaClient.auth.getSession();
    if(!owns())return false;
    if(ae||auth?.session?.user?.id!==owner)throw Error('Session changed. Sign in again.');
    const {data:proof,error:pe}=await supaClient.functions.invoke('project-media-v2',{body:{action:'payment_status',projectId:pid}});
    if(!owns())return false;
    if(pe||proof?.projectId!==pid||proof.verified!==true||proof.paid!==true||proof.paymentHeld===true)
      throw Error('Verified payment required before rating. If already paid, contact support; do not pay twice.');
    let row;
    try{
      const result=await supaClient.from('projects').update({rating,review})
        .eq('id',pid).eq('creator_id',owner).eq('freelancer_id',p.freelancerId)
        .eq('status','completed').eq('paid',true).select(columns).maybeSingle();
      if(!result.error)row=result.data;
    }catch(_){}
    if(!owns())return false;
    if(!matches(row)){
      // The update may have committed even if the response was lost.
      const result=await supaClient.from('projects').select(columns)
        .eq('id',pid).eq('creator_id',owner).eq('freelancer_id',p.freelancerId).maybeSingle();
      if(!owns())return false;
      if(result.error||!matches(result.data))throw Error('Review not confirmed. If a review already exists, contact support; otherwise retry.');
      row=result.data;
    }
    const projects=DB.projects(),current=projects.find(x=>x.id===pid);
    if(!current||current.creatorId!==owner||current.freelancerId!==p.freelancerId)return false;
    DB.saveProjects(projects.map(x=>x.id===pid?{...x,rating:row.rating,review:row.review||''}:x));
    showToast('Rating submitted! '+rating+' stars','ok','');
    return true;
  }catch(e){
    if(owns())showToast(e?.message||'Unable to save rating.','err','');
    return false;
  }finally{axReviewInFlight.delete(lock);}
}
async function submitReview() {
  const pid=activeManageProjectId;
  const field=document.getElementById('review-text');
  if(!pid||!field){showToast('No active project found','err','');return;}
  const rating=document.querySelectorAll('#sr1 span.lit').length;
  const ok=await axSubmitProjectReview(pid,rating,field.value||'');
  if(ok&&activeManageProjectId===pid&&document.getElementById('review-text')===field){
    wfStep=7;renderC('new');
  }
}

function cRate() {
  const mine = DB.projects().filter(p => p.creatorId === CU.id && p.freelancerId && p.status !== 'open');
  const toRate   = mine.filter(p => p.paid && p.status === 'completed' && (!p.rating || p.rating === 0));
  const awaiting = mine.filter(p => !p.paid);
  const rated    = mine.filter(p => p.paid && p.status === 'completed' && Number.isInteger(p.rating) && p.rating >= 1 && p.rating <= 5);
  const nameOf = (p) => DB.users().find(u => u.id === p.freelancerId)?.name || 'Freelancer';
  const stars  = (n) => '&#9733;'.repeat(n) + '&#9734;'.repeat(5 - n);

  return `
  <div class="page-head"><h2>Rate Freelancers</h2><p>Rate your editors after payment is complete</p></div>

  <div class="section-title">Ready to Rate${escapeHtml(toRate.length ? ` (${toRate.length})` : '')}</div>
  ${toRate.length
    ? toRate.map(p => `
        <div class="det-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;">
            <h4>${escapeHtml(p.title)}</h4><div class="pstatus s-co">Paid</div>
          </div>
          <p>${escapeHtml(nameOf(p))} &middot; &#8377;${escapeHtml(fmt(p.budget))} &middot; Completed</p>
          <div class="star-rating" id="sr-${escapeHtml(p.id)}">${[1,2,3,4,5].map(n => `<span data-app-click="${appEvent("rateStar", ["sr-" + String(p.id ?? ''), n])}">&#9733;</span>`).join('')}</div>
          <div class="fg" style="margin-top:10px;"><label>Write a Review</label><input id="rev-${escapeHtml(p.id)}" placeholder="Great work!"/></div>
          <button class="btn btn-primary btn-sm" data-app-click="${appEvent("saveRating", [String(p.id ?? '')])}">Submit Rating</button>
        </div>`).join('')
    : '<div class="alert alert-i">No freelancers waiting to be rated right now.</div>'}

  <div class="section-title" style="margin-top:22px;">Awaiting Payment${escapeHtml(awaiting.length ? ` (${awaiting.length})` : '')}</div>
  ${awaiting.length
    ? awaiting.map(p => `
        <div class="det-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;">
            <h4>${escapeHtml(p.title)}</h4><div class="pstatus s-pe">${escapeHtml(p.editedUploaded ? 'Payment Pending' : 'In Progress')}</div>
          </div>
          <p>${escapeHtml(nameOf(p))} &middot; &#8377;${escapeHtml(fmt(p.budget))}</p>
          <div class="alert alert-i" style="margin-top:8px;">
            ${escapeHtml(p.editedUploaded
              ? `Final video delivered. Complete the payment first - you can rate ${nameOf(p)} right after paying.`
              : `${nameOf(p)} is still working on this project. You can rate after the work is delivered and payment is complete.`)}
          </div>
          ${p.editedUploaded && !p.paid
            ? `<button class="btn btn-primary btn-sm" data-app-click="${appEvent("manageProject", [String(p.id ?? '')])}">Complete Payment</button>`
            : `<button class="btn btn-ghost btn-sm" data-app-click="${appEvent("manageProject", [String(p.id ?? '')])}">View Project</button>`}
        </div>`).join('')
    : '<div class="alert alert-i">No pending payments.</div>'}

  <div class="section-title" style="margin-top:22px;">Rated${escapeHtml(rated.length ? ` (${rated.length})` : '')}</div>
  ${rated.length
    ? rated.map(p => `
        <div class="det-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;">
            <h4>${escapeHtml(p.title)}</h4><div style="color:#f59e0b;font-size:1rem;">${stars(p.rating)}</div>
          </div>
          <p>${escapeHtml(nameOf(p))} &middot; &#8377;${escapeHtml(fmt(p.budget))} &middot; ${escapeHtml(p.rating)}/5</p>
          ${p.review ? `<div class="info-row"><span class="key">Your Review</span><span>${escapeHtml(p.review)}</span></div>` : ''}
        </div>`).join('')
    : '<div class="alert alert-i">You haven\'t rated any freelancers yet.</div>'}
  `;
}

async function saveRating(pid) {
  const field=document.getElementById('rev-'+pid);
  const stars=document.getElementById('sr-'+pid);
  if(!field||!stars)return;
  const rating=stars.querySelectorAll('span.lit').length;
  const ok=await axSubmitProjectReview(pid,rating,field.value||'');
  if(ok&&currentCreatorPage==='rate'&&document.getElementById('rev-'+pid)===field)renderC('rate');
}

function cProfile() {
  const u = CU;
  const links = u.portfolio_links || {};

  return `
  <div class="page-head"><h2>My Profile</h2></div>
  <div class="two-col">
    <div>
      <div class="det-card">
        <h4>Personal Info</h4>
        <div class="fg"><label>Full Name</label><input id="prof-name" value="${escapeHtml(u.name)}"/></div>
        <div class="fg"><label>Email</label><input value="${escapeHtml(u.email)}" disabled style="opacity:.5;"/></div>
        <div class="fg"><label>Phone</label><input id="prof-phone" value="${escapeHtml(u.phone || '')}"/></div>
        <div class="fg"><label>Primary Platform</label>
          <select id="prof-platform">${['YouTube', 'Instagram', 'LinkedIn', 'Multiple'].map(p => `<option ${escapeHtml(u.platform === p ? 'selected' : '')}>${escapeHtml(p)}</option>`).join('')}</select>
        </div>
        <button class="btn btn-primary" onclick="saveProfile()">Save Changes</button>
      </div>
      <div class="det-card">
        <h4>Account Stats</h4>${[['Projects Posted', DB.projects().filter(p => p.creatorId === CU.id).length],
          ['Completed', DB.projects().filter(p => p.creatorId === CU.id && p.status === 'completed').length],
          ['Member Since', new Date(u.createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })],
          ['Role', u.role.charAt(0).toUpperCase() + u.role.slice(1)]]
          .map(([k, v]) => `<div class="info-row"><span class="key">${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`).join('')}
      </div>
    </div>
    <div>
      <div class="det-card">
        <h4>Profile Photo</h4>
        <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
          <div class="sb-avatar sb-av-creator" style="width:80px;height:80px;font-size:2rem;overflow:hidden;" id="prof-photo-preview">
            ${u.photo_url ? `<img src="${safeMediaUrl(u.photo_url)}" style="width:100%;height:100%;object-fit:cover;">` : escapeHtml(u.avatar)}
          </div>
          <label class="btn btn-ghost btn-sm" style="cursor:pointer;margin:0;">
            Upload New Photo
            <input type="file" accept="image/*" style="display:none;" onchange="uploadProfilePhoto(this)">
          </label>
        </div>
      </div>
      <div class="det-card">
        <h4>Portfolio &amp; Links</h4>
        <div class="fg"><label>Instagram Profile Link</label><input id="bio-ig" placeholder="https://instagram.com/yourhandle" value="${escapeHtml(links.instagram || '')}"></div>
        <div class="fg"><label>YouTube Channel Link</label><input id="bio-yt" placeholder="https://youtube.com/@yourchannel" value="${escapeHtml(links.youtube || '')}"></div>
        <div class="fg"><label>Work Video Link (Best Work)</label><input id="bio-work" placeholder="Paste a link to your best work (YouTube/Drive/Vimeo)" value="${escapeHtml(links.video_link || '')}"></div>
        <button class="btn btn-primary btn-sm" onclick="savePortfolioLinks()">Save Links</button>
      </div>
    </div>
  </div>`;
}

function saveProfile() {
  const name = document.getElementById('prof-name')?.value?.trim();
  if (!name) { showToast('Name cannot be empty', 'err', ''); return; }
  const phone    = document.getElementById('prof-phone')?.value?.trim();
  const platform = document.getElementById('prof-platform')?.value;
  const users = DB.users(), u = users.find(x => x.id === CU.id);
  if (u) { u.name = name; u.phone = phone; u.platform = platform; u.avatar = name.charAt(0).toUpperCase(); DB.saveUsers(users); }
  CU = { ...CU, name, phone, platform }; DB.setCurrentUser(CU);
  document.getElementById('c-nav-name').textContent  = name.split(' ')[0];
  document.getElementById('c-sb-name').textContent   = name;
  document.getElementById('c-sb-avatar').textContent = name.charAt(0).toUpperCase();
  if (supaClient && CU.id) {
    supaClient.from('profiles').update({ name, phone, platform }).eq('id', CU.id).then(() => {});
  }
  showToast('Profile updated', 'ok', '');
}
// ────────────────────────────────────────
//  BROWSE FREELANCERS + DIRECT REQUEST
//  ⚠️ In functions ki sirf CALLS tumhare paste me thi, definitions nahi.
//  Logic faithful reconstruct hai — agar tumhare original ka behaviour alag
//  hai to apna original code yahan replace kar dena.
// ────────────────────────────────────────
let _browseSearch = '';
let _browseSort = 'best'; // 'best' | 'rating' | 'projects' | 'newest'
let _browseManagedOnly = false;
let _directReqFreelancerId = null;
let _directReqFreelancerName = null;
let _pendingManagedId = null;
let _pendingManagedName = null;
if (typeof window !== 'undefined' && typeof window._premiumActive === 'undefined') window._premiumActive = false;

function fisherYatesShuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function axBrowseSearchText(value) {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() : '';
}
function axBrowseSkills(profile) {
  return Array.isArray(profile.skills) ? profile.skills.filter(s => typeof s === 'string' && s.trim()) : [];
}
function axBrowseEligibleEditors(users, search, managedOnly) {
  const term = axBrowseSearchText(search);
  const unique = new Map();
  for (const u of Array.isArray(users) ? users : []) {
    if (!u || typeof u.id !== 'string' || !u.id || u.role !== 'freelancer') continue;
    unique.set(u.id, u);
  }
  return [...unique.values()].filter(f =>
    (!managedOnly || f.is_managed_editor === true) &&
    (!term || [f.name, f.profession, f.specialization, ...axBrowseSkills(f)].some(v => axBrowseSearchText(v).includes(term)))
  );
}
function hybridQualityScore(f) {
  const stats = axFreelancerStats(f.id);
  const skillBonus = Math.min(axBrowseSkills(f).length, 5) * 0.2;
  const portfolioBonus = (f.portfolio_links && typeof f.portfolio_links === 'object' && Object.values(f.portfolio_links).some(v => typeof v === 'string' && v.trim())) ? 0.5 : 0;
  return (stats.avgRating * 2) + stats.completedCount + skillBonus + portfolioBonus;
}

function cBrowseFreelancers() {
  let list = axBrowseEligibleEditors(DB.users(), _browseSearch, _browseManagedOnly);

  const statOf = (f) => axFreelancerStats(f.id);

  if (_browseSort === 'best') {
    list = fisherYatesShuffle(list).sort((a, b) => hybridQualityScore(b) - hybridQualityScore(a));
  } else if (_browseSort === 'rating') {
    list = list.sort((a, b) => statOf(b).avgRating - statOf(a).avgRating);
  } else if (_browseSort === 'projects') {
    list = list.sort((a, b) => statOf(b).completedCount - statOf(a).completedCount);
  } else if (_browseSort === 'newest') {
    list = list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  const sortLabels = { best: 'Best Match', rating: 'Top Rated', projects: 'Most Projects', newest: 'Newest' };

  return `
  <div class="page-head"><h2>Browse Editors</h2><p>${escapeHtml(list.length)} editor${escapeHtml(list.length !== 1 ? 's' : '')} available</p></div>
  <div style="display:flex;gap:10px;margin-bottom:16px;flex-wrap:wrap;align-items:center;">
    <input id="browse-search" class="browse-search" placeholder="Search by name, skill, or profession…" value="${escapeHtml(_browseSearch || '')}" oninput="cBrowseSearch(this.value)" style="flex:1;min-width:200px;padding:10px 14px;border:1px solid var(--glass-border);border-radius:var(--radius-sm);background:var(--surface);color:var(--text);"/>
    <button class="btn btn-sm ${escapeHtml(_browseManagedOnly ? 'btn-primary' : 'btn-ghost')}" onclick="cBrowseToggleManaged()">🏆 Managed only</button>
    <div style="position:relative;">
      <button class="btn btn-ghost btn-sm" onclick="toggleSortDropdown(event)">Sort: ${escapeHtml(sortLabels[_browseSort] || 'Best Match')} ▾</button>
      <div id="browse-sort-dropdown" style="display:none;position:absolute;right:0;top:110%;background:var(--surface);border:1px solid var(--glass-border);border-radius:var(--radius-sm);box-shadow:var(--shadow);z-index:50;min-width:160px;overflow:hidden;">
        ${Object.entries(sortLabels).map(([k, lbl]) => `<div class="sort-opt" style="padding:9px 14px;cursor:pointer;font-size:.82rem;${escapeHtml(_browseSort === k ? 'background:var(--accent-soft);color:var(--accent);font-weight:600;' : '')}" data-app-click="${appEvent("cBrowseSort", [String(k ?? '')])}">${escapeHtml(lbl)}</div>`).join('')}
      </div>
    </div>
  </div>
  <div class="f-grid">
    ${list.length ? list.map(f => {
      const st = statOf(f);
      const ratingDisplay = st.avgRating > 0 ? st.avgRating.toFixed(1) : 'New';
      const stars = st.avgRating > 0
        ? Array.from({ length: 5 }, (_, i) => `<span style="color:${escapeHtml(i < Math.round(st.avgRating) ? 'var(--yellow)' : 'rgba(0,0,0,0.12)')}">&#9733;</span>`).join('')
        : `<span style="color:var(--text-3);font-size:.65rem;">No ratings yet</span>`;
      return `
      <div class="f-card">
        <div class="f-avatar" style="${escapeHtml(f.photo_url ? 'background:transparent;' : '')}">${f.photo_url ? `<img src="${safeMediaUrl(f.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">` : (escapeHtml(f.avatar || 'F'))}</div>
        <div class="f-name">${escapeHtml(f.name)}${f.is_managed_editor ? ` <span class="tag" style="background:var(--accent);color:#fff;font-size:.58rem;vertical-align:middle;">🏆 Managed</span>` : ''}</div>
        <div class="stars">${stars}</div>
        <div class="f-rate">${escapeHtml(ratingDisplay)} &middot; ${escapeHtml(st.completedCount)} Projects</div>
        <div class="f-spec" style="font-weight:700;color:var(--accent2);">Freelancer</div>
        <div class="f-spec" style="font-size:.64rem;color:var(--text-3);">Specialty: ${escapeHtml(f.is_managed_editor && f.specialization ? f.specialization : (f.profession || 'Video Editor'))}</div>
        ${f.is_managed_editor && (f.min_price_longform || f.min_price_reel) ? `<div style="font-size:.68rem;color:var(--accent);font-weight:600;margin-top:2px;">${escapeHtml(f.min_price_longform ? 'Long-form from ₹' + f.min_price_longform : '')}${escapeHtml(f.min_price_longform && f.min_price_reel ? ' · ' : '')}${escapeHtml(f.min_price_reel ? 'Reel from ₹' + f.min_price_reel : '')}</div>` : ''}
        <div style="display:flex;flex-direction:column;gap:6px;width:100%;margin-top:10px;">
          <button class="btn btn-outline-f btn-xs full-btn" data-app-click="${appEvent("viewFreelancerPortfolio", [String(f.id ?? '')])}">View Portfolio</button>
          <button class="btn btn-primary btn-xs full-btn" data-app-click="${appEvent("openSendRequestModal", [String(f.id ?? ''), String(f.name ?? '')])}">Send Request →</button>
        </div>
      </div>`;
    }).join('') : `<div style="color:var(--text-3);font-size:.85rem;grid-column:1/-1;padding:24px 0;text-align:center;">No editors match your search.</div>`}
  </div>`;
}

function cBrowseSearch(val) {
  _browseSearch = val;
  const m = document.getElementById('c-main');
  if (m) {
    m.innerHTML = cBrowseFreelancers();
    const inp = document.getElementById('browse-search');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }
}

function cBrowseSort(key) {
  _browseSort = key;
  closeSortDropdown();
  const m = document.getElementById('c-main');
  if (m) m.innerHTML = cBrowseFreelancers();
}

function cBrowseToggleManaged() {
  _browseManagedOnly = !_browseManagedOnly;
  const m = document.getElementById('c-main');
  if (m) m.innerHTML = cBrowseFreelancers();
}

function toggleSortDropdown(e) {
  if (e) e.stopPropagation();
  const dd = document.getElementById('browse-sort-dropdown');
  if (!dd) return;
  const open = dd.style.display === 'block';
  dd.style.display = open ? 'none' : 'block';
  if (!open) {
    setTimeout(() => document.addEventListener('click', _sortOutsideHandler), 0);
  } else {
    document.removeEventListener('click', _sortOutsideHandler);
  }
}

function _sortOutsideHandler(e) {
  const dd = document.getElementById('browse-sort-dropdown');
  if (dd && !dd.contains(e.target)) closeSortDropdown();
}

function closeSortDropdown() {
  const dd = document.getElementById('browse-sort-dropdown');
  if (dd) dd.style.display = 'none';
  document.removeEventListener('click', _sortOutsideHandler);
}

function openSendRequestModal(freelancerId, freelancerName) {
  const _mgd = DB.users().find(u => u.id === freelancerId);
  if (_mgd && _mgd.is_managed_editor && !isPremiumCreator()) {
    openPremiumModal(freelancerId, freelancerName);
    return;
  }
  _directReqFreelancerId = freelancerId;
  _directReqFreelancerName = freelancerName;

  const bodyHtml = `
    <div class="fg"><label>Project Title</label><input id="dr-title" placeholder="e.g. YouTube Vlog Edit – EP12"/></div>
    <div class="fg"><label>Description</label><textarea id="dr-desc" placeholder="Describe what you need edited…"></textarea></div>
    <div class="fg"><label>Content Type</label>
      <select id="dr-content">${['YouTube Long-form', 'Instagram Reel', 'YouTube Shorts', 'LinkedIn Video', 'Brand Video', 'Documentary', 'Podcast Edit'].map(t => `<option>${escapeHtml(t)}</option>`).join('')}</select>
    </div>
    <div class="fg"><label>Budget (₹)</label><input id="dr-budget" type="number" min="1" placeholder="200"/></div>
    <div class="fg"><label>Deadline</label><input id="dr-deadline" type="date" min="${escapeHtml(axProjectToday())}"/></div>`;

  showModal(`Send Request to ${freelancerName}`, bodyHtml, submitDirectRequest);
  document.getElementById('modal-confirm').textContent = 'Send Request';
}

async function submitDirectRequest() {
  const title = document.getElementById('dr-title')?.value?.trim();
  const desc = document.getElementById('dr-desc')?.value?.trim() || '';
  const contentType = document.getElementById('dr-content')?.value || '';
  const budget = axParseProjectBudget(document.getElementById('dr-budget')?.value);
  const deadline = document.getElementById('dr-deadline')?.value || '';

  if (!title) { showToast('Please enter a project title', 'err', ''); return; }
  if (budget === null) { showToast('Enter a positive whole-rupee budget.', 'err', ''); return; }
  if (!axValidProjectDeadline(deadline)) { showToast('Choose a valid deadline, today or later.', 'err', ''); return; }
  if (!_directReqFreelancerId) { showToast('No freelancer selected', 'err', ''); return; }

  const newP = {
    id: pid(), creatorId: CU.id,
    title, description: desc, budget,
    contentType, deadline, priority: 'Normal',
    freelancerId: null,
    invited_freelancers: [_directReqFreelancerId],
    status: 'open', rawShared: true,
    editedUploaded: false, paid: false, rating: 0, review: '', createdAt: Date.now()
  };

  const projs = DB.projects(); projs.push(newP); DB.saveProjects(projs);

  if (supaClient) {
    const { error } = await supaClient.from('projects').insert({
      id: newP.id, creator_id: CU.id, freelancer_id: null,
      invited_freelancers: [_directReqFreelancerId],
      title, description: desc, budget,
      content_type: contentType, deadline, priority: 'Normal',
      status: 'open', raw_shared: true, edited_uploaded: false, paid: false
    });
    if (error) {
      showToast('DB Error: ' + error.message, 'err', '');
      DB.saveProjects(DB.projects().filter(x => x.id !== newP.id));
      return;
    }
    sendProjectNotificationEmail(_directReqFreelancerId, title, budget, deadline, contentType, newP.id);
  }

  showToast(`Request sent to ${_directReqFreelancerName || 'editor'}!`, 'ok', '🎉');
  _directReqFreelancerId = null;
  _directReqFreelancerName = null;
  cPage('projects', document.querySelector('[data-page=projects]'));
}


/* ═══════════════════════════════════════════════
   MANAGED EDITING — premium-gated dedicated section (creator)
   ═══════════════════════════════════════════════ */
function isPremiumCreator() { return !!CU && window._premiumUserId === CU.id && window._premiumActive === true && Date.now() - window._premiumCheckedAt < 60000; }
function premiumPrice() { return (window._premiumPlan && window._premiumPlan.price != null) ? Number(window._premiumPlan.price) : 99; }
function premiumTrialDays() { return (window._premiumPlan && window._premiumPlan.trial_days != null) ? Number(window._premiumPlan.trial_days) : 7; }

function cManagedEditing() {
  const editors = DB.users().filter(u => u.role === 'freelancer' && u.is_managed_editor);
  const premium = isPremiumCreator();

  const manageButton = '<button class="btn btn-secondary btn-sm" onclick="openPremiumManagement()" style="margin-top:10px;">Manage / Cancel Subscription</button>';
  const banner = premium
    ? `<div style="display:flex;align-items:center;gap:10px;background:linear-gradient(135deg,rgba(22,163,74,.12),rgba(22,163,74,.05));border:1.5px solid rgba(22,163,74,.3);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:18px;">
         <div style="font-size:1.3rem;">✅</div>
         <div><div style="font-weight:700;color:var(--green);font-size:.9rem;">Premium Active</div>
         <div style="font-size:.75rem;color:var(--text-3);">You can send unlimited requests to Managed Editors.</div>${manageButton}</div>
       </div>`
    : `<div style="background:linear-gradient(135deg,rgba(224,92,42,.1),rgba(124,58,237,.08));border:1.5px solid rgba(224,92,42,.3);border-radius:var(--radius-lg);padding:18px;margin-bottom:18px;">
         <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
           <span style="font-size:1.3rem;">🏆</span>
           <span style="font-weight:800;font-size:1rem;color:var(--text);">Aalynex Premium — ₹${escapeHtml(premiumPrice())}<span style="font-size:.7rem;color:var(--text-3);font-weight:600;">/month</span></span>
         </div>
         <div style="font-size:.8rem;color:var(--text-2);margin-bottom:10px;">Unlock <b>Managed Editors</b> — hand-picked, verified pros. View portfolios for free; go Premium to send requests.</div>
         <button class="btn btn-primary btn-sm" onclick="openPremiumModal()">Unlock Premium →</button>
         ${manageButton}
       </div>`;

  const cards = editors.length ? editors.map(f => {
    const publicStats = axFreelancerStats(f.id);
    const avg = publicStats.avgRating;
    const ratingDisplay = avg > 0 ? avg.toFixed(1) : 'New';
    const stars = avg > 0
      ? Array.from({ length: 5 }, (_, i) => `<span style="color:${escapeHtml(i < Math.round(avg) ? 'var(--yellow)' : 'rgba(0,0,0,0.12)')}">&#9733;</span>`).join('')
      : `<span style="color:var(--text-3);font-size:.65rem;">No ratings yet</span>`;
    const priceLine = (f.min_price_longform || f.min_price_reel)
      ? `<div style="font-size:.68rem;color:var(--accent);font-weight:600;margin-top:2px;">${escapeHtml(f.min_price_longform ? 'Long-form from ₹' + f.min_price_longform : '')}${escapeHtml(f.min_price_longform && f.min_price_reel ? ' · ' : '')}${escapeHtml(f.min_price_reel ? 'Reel from ₹' + f.min_price_reel : '')}</div>`
      : '';
    return `
    <div class="f-card">
      <div class="f-avatar" style="${escapeHtml(f.photo_url ? 'background:transparent;' : '')}">${f.photo_url ? `<img src="${safeMediaUrl(f.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">` : (escapeHtml(f.avatar || 'F'))}</div>
      <div class="f-name">${escapeHtml(f.name)} <span class="tag" style="background:var(--accent);color:#fff;font-size:.58rem;vertical-align:middle;">🏆 Managed</span></div>
      <div class="stars">${stars}</div>
      <div class="f-rate">${escapeHtml(ratingDisplay)} &middot; ${escapeHtml(publicStats.completedCount)} Projects</div>
      <div class="f-spec">${escapeHtml(f.specialization || f.profession || 'Managed Editor')}</div>
      ${priceLine}
      <div style="display:flex;flex-direction:column;gap:6px;width:100%;margin-top:10px;">
        <button class="btn btn-outline-f btn-xs full-btn" data-app-click="${appEvent("viewFreelancerPortfolio", [String(f.id ?? '')])}">View Portfolio</button>
        <button class="btn btn-primary btn-xs full-btn" data-app-click="${appEvent("requestManagedEditor", [String(f.id ?? '')])}">${escapeHtml(premium ? 'Send Request →' : '🔒 Send Request')}</button>
      </div>
    </div>`;
  }).join('') : `<div style="color:var(--text-3);font-size:.85rem;grid-column:1/-1;padding:32px 0;text-align:center;">No Managed Editors available yet. Check back soon! 🏆</div>`;

  return `
  <div class="page-head"><h2>🏆 Managed Editing</h2><p>Hand-picked, verified pro editors — premium quality, managed by Aalynex</p></div>
  ${banner}
  <div class="f-grid">${cards}</div>`;
}

let axManagedPremiumRequest = 0;
async function requestManagedEditor(id) {
  if (!CU || CU.role !== 'creator' || !supaClient) return;
  const u = DB.users().find(x => x.id === id);
  if (!u || !u.is_managed_editor) { showToast('Managed editor unavailable. Refresh and retry.', 'err'); return; }
  const account = CU.id, epoch = window._premiumEpoch, accountEpoch = window._accountSessionEpoch || 0;
  const page = currentCreatorPage, seq = ++axManagedPremiumRequest;
  const active = await refreshPremiumStatusResult(CU);
  if (!CU || CU.id !== account || window._premiumEpoch !== epoch ||
      (window._accountSessionEpoch || 0) !== accountEpoch || seq !== axManagedPremiumRequest || currentCreatorPage !== page) return;
  if (active === null) { showToast('Could not verify Premium. Please retry; do not pay again.', 'err'); return; }
  if (active === true) openSendRequestModal(id, u.name || 'Editor');
  else openPremiumModal(id, u.name || 'Editor');
}

function openPremiumModal(pendingId, pendingName) {
  _pendingManagedId = pendingId || null;
  _pendingManagedName = pendingName || null;
  const feats = ['Send requests to Managed Editors (hand-picked pros)', 'Priority delivery & verified quality', 'Unlimited managed-editor requests', 'Cancel anytime'];
  const bodyHtml = `
    <div style="text-align:center;margin-bottom:6px;">
      <div style="font-size:2rem;">🏆</div>
      <div style="font-family:'Outfit',sans-serif;font-weight:800;font-size:1.4rem;color:var(--text);">Aalynex Premium</div>
      <div style="font-size:1.6rem;font-weight:800;color:var(--accent);">₹${escapeHtml(premiumPrice())}<span style="font-size:.85rem;color:var(--text-3);font-weight:600;">/month</span></div>
      <div style="font-size:.78rem;color:var(--text-3);margin-top:2px;">Eligible new subscribers may receive a ${escapeHtml(premiumTrialDays())}-day trial. Final trial eligibility is checked by the server. A payment-method authorization may be required; review the amount in Razorpay before confirming.</div>
    </div>
    <div style="background:var(--bg2);border:1px solid var(--glass-border);border-radius:12px;padding:14px 16px;margin:12px 0;">
      ${feats.map(x => `<div style="display:flex;align-items:center;gap:8px;font-size:.82rem;color:var(--text-2);margin:6px 0;"><span style="color:var(--green);font-weight:700;">✓</span> ${escapeHtml(x)}</div>`).join('')}
    </div>
    ${pendingName ? `<div style="font-size:.78rem;color:var(--text-3);text-align:center;">After unlocking, your request to <b>${escapeHtml(pendingName)}</b> will continue automatically.</div>` : ''}`;
  showModal('Unlock Premium', bodyHtml, startPremiumCheckout);
  const cb = document.getElementById('modal-confirm');
  if (cb) cb.textContent = 'Continue to Secure Checkout →';
}

async function premiumApi(name, payload, ownerId, epoch) {
  if (!CU || CU.id !== ownerId || window._premiumEpoch !== epoch) throw new Error('Account changed. Please reopen checkout.');
  const { data: { session } } = await supaClient.auth.getSession();
  if (!CU || CU.id !== ownerId || window._premiumEpoch !== epoch) throw new Error('Account changed. Please reopen checkout.');
  if (!session?.access_token || session.user?.id !== ownerId) throw new Error('Please log in again.');
  const response = await fetch(SUPABASE_URL + '/functions/v1/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!CU || CU.id !== ownerId || window._premiumEpoch !== epoch) throw new Error('Account changed. Checkout result was not applied.');
  if (!response.ok) throw new Error(result.error || 'Premium service unavailable.');
  return result;
}

async function startPremiumCheckout() {
  if (!supaClient || !CU) { showToast('Please log in again', 'err'); return; }
  if (!window.Razorpay) { showToast('Payment SDK not loaded', 'err'); return; }
  if (window._premiumCheckoutBusy) { showToast('Checkout is already open', 'info'); return; }
  const ownerId = CU.id, epoch = window._premiumEpoch;
  const pendId = _pendingManagedId, pendName = _pendingManagedName;
  const cb = document.getElementById('modal-confirm');
  let finishing = false;
  window._premiumCheckoutBusy = true;
  if (cb) { cb.disabled = true; cb.textContent = 'Starting…'; }
  const stillOwner = () => !!CU && CU.id === ownerId && window._premiumEpoch === epoch;
  const release = () => {
    if (!stillOwner()) return;
    window._premiumCheckoutBusy = false;
    if (cb) { cb.disabled = false; cb.textContent = 'Continue to Secure Checkout →'; }
  };
  const afterVerification = async () => {
    if (!stillOwner()) return;
    // Query server entitlement again, even after a success callback.
    const active = await refreshPremiumStatus(CU);
    if (!stillOwner()) return;
    if (!active) { showToast('Verification is processing. Do not pay again; refresh shortly.', 'info'); return; }
    showToast('Premium verified and active.', 'ok');
    if (pendId) {
      _pendingManagedId = null; _pendingManagedName = null;
      openSendRequestModal(pendId, pendName);
    } else if (CU.role === 'creator') renderC('managed');
  };
  try {
    const data = await premiumApi('premium-subscribe', {}, ownerId, epoch);
    if (data.already_active) { await afterVerification(); release(); return; }
    if (!/^sub_[A-Za-z0-9]+$/.test(data.subscription_id || '') || !data.checkout_intent_id || !data.key_id) throw new Error('Incomplete checkout response. Please contact support.');
    const price = Number(data.price), trialDays = Number(data.trial_days);
    if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(trialDays) || trialDays < 0) throw new Error('Invalid checkout terms.');
    const checkout = new window.Razorpay({
      key: data.key_id, subscription_id: data.subscription_id,
      name: 'Aalynex Premium', description: trialDays > 0 ? `${trialDays}-day trial, then ₹${price}/month` : `₹${price}/month`,
      image: 'aalynex-logo.png', prefill: { name: CU.name, email: CU.email || '', contact: CU.phone || '' }, theme: { color: '#E05C2A' },
      handler: async function (response) {
        if (!stillOwner() || finishing) return;
        finishing = true;
        try {
          if (!response?.razorpay_payment_id || !response.razorpay_signature || response.razorpay_subscription_id !== data.subscription_id) throw new Error('Incomplete checkout verification response.');
          await premiumApi('premium-verify', {
            checkout_intent_id: data.checkout_intent_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_subscription_id: response.razorpay_subscription_id,
            razorpay_signature: response.razorpay_signature,
          }, ownerId, epoch);
          await afterVerification();
        } catch (error) {
          if (stillOwner()) { window._premiumActive = false; showToast('Premium not confirmed: ' + error.message + ' Do not pay again if charged.', 'err'); }
        } finally { release(); }
      },
      modal: { ondismiss: function () {
        if (finishing || !stillOwner()) return;
        release(); showToast('Checkout closed. This does not cancel an existing subscription.', 'info');
      } },
    });
    checkout.on('payment.failed', function () { if (stillOwner()) showToast('Payment was not confirmed. Close checkout and review status before retrying.', 'warn'); });
    checkout.open();
  } catch (error) {
    if (stillOwner()) showToast('Could not start: ' + error.message, 'err');
    release();
  }
}


/* Subscription management: owned mappings only; cancellation is immediate, not a refund. */
async function openPremiumManagement() {
  if (!CU || !supaClient) { showToast('Please log in again', 'err'); return; }
  const ownerId = CU.id, epoch = window._premiumEpoch;
  const owner = () => !!CU && CU.id === ownerId && window._premiumEpoch === epoch;
  showModal('Manage Premium subscription', '<div id="premium-management-result">Loading your subscriptions…</div>', () => {});
  const cb = document.getElementById('modal-confirm');
  if (cb) { cb.disabled = false; cb.textContent = 'Close'; }
  const panel = document.getElementById('premium-management-result');
  const visible = () => owner() && panel.isConnected && document.getElementById('modal-bg').classList.contains('show');
  const message = text => { if (visible()) panel.textContent = text; };
  try {
    const data = await premiumApi('premium-manage', {}, ownerId, epoch);
    if (!visible()) return;
    if (!Array.isArray(data.subscriptions)) throw new Error('Invalid subscription response');
    panel.textContent = '';
    const note = document.createElement('p');
    note.textContent = 'Cancel now stops this subscription immediately and ends Premium access, including any remaining trial or paid period. It does not issue an automatic refund. A charge already in progress may still complete. Contact support for refunds or any subscription not listed here.';
    panel.appendChild(note);
    if (!data.subscriptions.length) { const empty=document.createElement('p'); empty.textContent='No linked subscriptions found for this account.';panel.appendChild(empty); }
    for (const sub of data.subscriptions) {
      const row=document.createElement('div');row.style.cssText='border-top:1px solid var(--glass-border);padding:12px 0;overflow-wrap:anywhere;';
      const label=document.createElement('p');label.textContent=String(sub.subscription_id)+' — '+String(sub.status);row.appendChild(label);
      if(sub.current_period_end) { const dates=document.createElement('p');dates.textContent='Verified period end: '+String(sub.current_period_end);row.appendChild(dates); }
      if(sub.can_cancel===true) {
        const button=document.createElement('button');button.type='button';button.className='btn btn-secondary btn-sm';button.textContent='Cancel subscription now';
        button.addEventListener('click',async()=>{
          if(!visible()||button.disabled)return;
          if(!window.confirm('Cancel this subscription immediately? Premium access ends now, including remaining trial or paid time. No automatic refund is issued. A charge already in progress may still complete.'))return;
          if(!visible())return;
          panel.querySelectorAll('button').forEach(b=>b.disabled=true);
          button.textContent='Confirming cancellation…';
          try {
            const result=await premiumApi('premium-cancel',{checkout_intent_id:sub.checkout_intent_id,confirm_immediate:true},ownerId,epoch);
            if(!owner())return;
            if(result.ok!==true||!['cancelled','expired'].includes(result.status))throw new Error('Cancellation not confirmed');
            ++window._premiumStatusSeq;
            window._premiumActive=false;window._premiumCheckedAt=0;
            message('Subscription cancellation confirmed. No automatic refund was issued.');
            await refreshPremiumStatus(CU);
            if(owner() && currentCreatorPage==='managed' && typeof renderC==='function')renderC('managed');
          } catch(error) {
            if(!visible())return;
            message('Cancellation not confirmed: '+error.message+' Close and reopen Manage to check. Do not create another payment; contact support if needed.');
          }
        });row.appendChild(button);
      }
      panel.appendChild(row);
    }
  } catch(error) { message('Could not load subscriptions: '+error.message); }
}
