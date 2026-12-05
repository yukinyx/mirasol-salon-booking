const $ = (id) => document.getElementById(id);
const STATUSES = ['booked', 'done', 'cancelled', 'no-show'];
const FINAL = ['done', 'cancelled', 'no-show'];
const STATUS_LABEL = { booked: 'Booked', done: 'Done', cancelled: 'Cancelled', 'no-show': 'No-show' };
let pin = '';
const history = { status: '', sort: 'desc' };
const inbox = { id: '', name: '' };
let pollTimer = null;

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function todayPH() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function shiftDay(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function timeRange(time, duration) {
  const fmt = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
  const h = Number(time.slice(0, 2));
  return `${fmt(h)} - ${fmt(h + duration)}`;
}

async function api(path, data, method) {
  const options = { method: method || (data ? 'POST' : 'GET'), headers: { 'x-admin-pin': pin } };
  if (data) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    showPinForm('Wrong PIN');
  }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function showPinForm(error = '') {
  if (typeof closePanel === 'function' && openPanelId) closePanel();
  $('staff').hidden = true;
  $('pinForm').hidden = false;
  $('pinMsg').textContent = error;
  $('pin').focus();
}

const statusSelect = (b) => `
  <select data-status="${esc(b.id)}" aria-label="Status for ${esc(b.id)}">
    ${STATUSES.map((s) => `<option value="${s}" ${s === b.status ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
  </select>`;

const photoNotes = (b) => `
  ${b.hasPhoto ? `<button type="button" class="plain" data-photo="${esc(b.id)}">View photo</button>` : ''}
  ${b.notes ? `<span class="note">${esc(b.notes)}</span>` : ''}
  ${!b.hasPhoto && !b.notes ? '<span class="muted">-</span>' : ''}`;

const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const stamp = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');

// Active appointments: only bookings still "booked" for the chosen day.
async function getBookings() {
  const day = $('day').value;
  const res = await api('/api/bookings?view=active&date=' + day);
  $('daySummary').textContent = `${res.summary.active} active appointment(s), expected ${peso(res.summary.expected)}`;

  $('bookingRows').innerHTML = res.data.length
    ? res.data.map((b, i) => `
      <tr style="--i:${i}" data-row="${esc(b.id)}">
        <td>${timeRange(b.time, b.duration)}</td>
        <td>${esc(b.id)}</td>
        <td>${esc(b.customer)}</td>
        <td>${esc(b.mobile)}</td>
        <td>${esc(b.hairstyle)}</td>
        <td>${esc(b.stylist)}</td>
        <td class="num">${b.price ? peso(b.price) : 'At salon'}</td>
        <td>${photoNotes(b)}</td>
        <td>${statusSelect(b)}</td>
      </tr>`).join('')
    : '<tr><td colspan="9" class="muted">No active appointments on this day</td></tr>';
}

// Appointment history from the database, filtered by final status and sorted by appointment date.
async function getHistory() {
  const params = new URLSearchParams({ view: 'history', sort: history.sort });
  if (history.status) params.set('status', history.status);
  const res = await api('/api/bookings?' + params);
  for (const el of $('historyTabs').querySelectorAll('[data-count]')) el.textContent = res.counts[el.dataset.count] || 0;
  $('historyRows').innerHTML = res.data.length
    ? res.data.map((b, i) => `
      <tr style="--i:${Math.min(i, 20)}">
        <td>${shortDate(b.date)}</td>
        <td>${timeRange(b.time, b.duration)}</td>
        <td><span class="status-badge ${esc(b.status)}">${STATUS_LABEL[b.status] || esc(b.status)}</span></td>
        <td>${esc(b.id)}</td>
        <td>${esc(b.customer)}</td>
        <td>${esc(b.mobile)}</td>
        <td>${esc(b.hairstyle)}</td>
        <td>${esc(b.stylist)}</td>
        <td class="num">${b.price ? peso(b.price) : 'At salon'}</td>
        <td>${photoNotes(b)}</td>
        <td class="muted">${stamp(b.statusChangedAt || b.updatedAt)}</td>
        <td>${statusSelect(b)}</td>
      </tr>`).join('')
    : `<tr><td colspan="12" class="muted">No ${history.status ? STATUS_LABEL[history.status].toLowerCase() + ' ' : ''}appointments yet</td></tr>`;
}

let styles = [];
let editingId = '';
let photoUpload = ''; // resized photo chosen with "Upload photo", sent as photoUpload

// Shrinks a chosen photo to at most 800px on its longest side, as a JPEG, before upload.
function resizePhoto(file, maxSize = 800) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error("Couldn't read that image"));
    img.src = URL.createObjectURL(file);
  });
}

// Shows the uploaded photo, else the pasted link, else "No photo".
function showStylePreview() {
  const src = photoUpload || $('styleForm').photo.value.trim();
  $('stylePreview').innerHTML = src
    ? `<img src="${esc(src)}" alt="Hairstyle photo preview">`
    : '<span>No photo</span>';
  $('clearUpload').hidden = !photoUpload;
  $('styleForm').photo.disabled = Boolean(photoUpload);
}

function clearUpload() {
  photoUpload = '';
  $('styleFile').value = '';
  showStylePreview();
}
const pencilIcon = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const trashIcon = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

async function getHairstyles() {
  const res = await fetch('/api/hairstyles').then((r) => r.json());
  styles = res.data;
  if (!$('styleCategory').options.length) {
    $('styleCategory').innerHTML = res.categories.map((c) => `<option>${c}</option>`).join('');
  }
  $('styleRows').innerHTML = res.data.map((s, i) => `
    <tr style="--i:${i}">
      <td>${s.photo ? `<img class="thumb" src="${esc(s.photo)}" alt="" loading="lazy">` : '<span class="thumb thumb-empty"></span>'}</td>
      <td>${esc(s.name)}</td>
      <td>${esc(s.category)}</td>
      <td class="num">${s.custom ? 'At salon' : peso(s.price)}</td>
      <td class="num">${s.duration}</td>
      <td class="num actions">
        <button type="button" class="plain icon-btn" data-edit="${esc(s.id)}" aria-label="Edit ${esc(s.name)}" title="Edit">${pencilIcon}</button>
        <button type="button" class="plain icon-btn danger" data-delete="${esc(s.id)}" aria-label="Delete ${esc(s.name)}" title="Delete">${trashIcon}</button>
      </td>
    </tr>`).join('');
}

// Switches the Add Hairstyle form into editing the chosen hairstyle, or back.
function setEditMode(style) {
  const form = $('styleForm');
  editingId = style ? style.id : '';
  $('styleFormTitle').textContent = style ? `Edit ${style.name}` : 'Add Hairstyle';
  $('styleSubmit').textContent = style ? 'Save Changes' : 'Add Hairstyle';
  $('cancelEdit').hidden = !style;
  $('styleBox').classList.toggle('editing', Boolean(style));
  if (!style) {
    form.reset();
    return clearUpload();
  }
  for (const field of ['name', 'category', 'price', 'duration', 'photo', 'credit', 'description']) {
    form[field].value = style[field] === undefined || style[field] === null ? '' : style[field];
  }
  // "Others" has no fixed price.
  form.price.disabled = Boolean(style.custom);
  if (style.custom) form.price.value = '';
  form.price.placeholder = style.custom ? 'At salon' : '';
  clearUpload();
  $('styleBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
  form.name.focus({ preventScroll: true });
}

const initials = (name) => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const xIcon = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

async function getBarbers() {
  const res = await api('/api/stylists');
  $('barberList').innerHTML = res.data.map((b, i) => `
    <li style="--i:${i}">
      <span class="avatar">${esc(initials(b.name))}</span>
      <span>${esc(b.name)}</span>
      <button type="button" class="plain remove" data-remove="${esc(b.id)}" data-name="${esc(b.name)}" aria-label="Remove ${esc(b.name)}">${xIcon}</button>
    </li>`).join('');
}

// ---------- Barber notifications ----------

async function getInboxPicker() {
  const [barbers, unread] = await Promise.all([api('/api/stylists'), api('/api/notifications/unread')]);
  const total = barbers.data.reduce((sum, b) => sum + (unread.data[b.id] || 0), 0);
  $('notesTotal').hidden = !total;
  $('notesTotal').textContent = total;
  $('inboxPick').innerHTML = barbers.data.map((b, i) => {
    const n = unread.data[b.id] || 0;
    return `<button type="button" class="plain inbox-btn ${b.id === inbox.id ? 'on' : ''}" data-inbox="${esc(b.id)}" data-name="${esc(b.name)}" style="--i:${i}">
      <span class="avatar">${esc(initials(b.name))}</span>${esc(b.name)}
      ${n ? `<span class="unread-badge" aria-label="${n} unread">${n}</span>` : ''}
    </button>`;
  }).join('');
}

async function openInbox() {
  if (!inbox.id) return;
  const res = await api('/api/notifications/stylists/' + inbox.id);
  $('inbox').hidden = false;
  $('inboxName').textContent = `${res.stylist}: ${res.unread} unread`;
  $('markRead').disabled = res.unread === 0;
  $('inboxList').innerHTML = res.data.length
    ? res.data.map((n, i) => `
      <li class="note-item ${n.read ? '' : 'unread'}" style="--i:${Math.min(i, 12)}">
        <span class="dot" aria-hidden="true"></span>
        <div>
          <p class="note-msg">${esc(n.message)}</p>
          <p class="note-meta">Ref ${esc(n.details.ref)} · ${esc(n.details.service)} · ${stamp(n.createdAt)}${n.read ? '' : ' · <strong>New</strong>'}</p>
        </div>
      </li>`).join('')
    : '<li class="muted note-empty">No notifications yet</li>';
}

async function getStatus() {
  const h = await fetch('/api/health').then((r) => r.json()).catch(() => null);
  $('dbStatus').textContent = h
    ? (h.database.engine === 'Cloud database' ? 'Online · Database connected' : 'Local test mode')
    : 'Server not reachable';
}

async function openStaff() {
  $('pinForm').hidden = true;
  $('staff').hidden = false;
  await Promise.all([getBookings(), getHistory(), getHairstyles(), getBarbers(), getInboxPicker()]);
  // Check for new appointments every 30 seconds while the dashboard is open.
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if ($('staff').hidden || document.hidden) return;
    getInboxPicker().catch(() => {});
    if (inbox.id) openInbox().catch(() => {});
    getBookings().catch(() => {});
  }, 30000);
}

$('pinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  pin = $('pin').value.trim();
  try {
    await openStaff();
    $('pin').value = '';
  } catch (err) {
    if (!$('pinForm').hidden) return;
    $('pinMsg').textContent = err.message;
  }
});

$('day').addEventListener('change', getBookings);
$('prevDay').addEventListener('click', () => { $('day').value = shiftDay($('day').value, -1); getBookings(); });
$('nextDay').addEventListener('click', () => { $('day').value = shiftDay($('day').value, 1); getBookings(); });
$('today').addEventListener('click', () => { $('day').value = todayPH(); getBookings(); });

$('cancelEdit').addEventListener('click', () => {
  $('styleForm').price.disabled = false;
  $('styleMsg').textContent = '';
  setEditMode(null);
});

$('styleRows').addEventListener('click', async (e) => {
  const edit = e.target.closest('button[data-edit]');
  const del = e.target.closest('button[data-delete]');
  const msg = $('styleMsg');
  if (edit) {
    msg.textContent = '';
    $('styleForm').price.disabled = false;
    setEditMode(styles.find((s) => s.id === edit.dataset.edit));
    return;
  }
  if (!del) return;
  const style = styles.find((s) => s.id === del.dataset.delete);
  if (!style) return;
  if (!confirm(`Delete ${style.name}? Customers will no longer see it. Existing bookings keep their details.`)) return;
  try {
    await api('/api/hairstyles/' + style.id, null, 'DELETE');
    if (editingId === style.id) setEditMode(null);
    msg.className = 'msg ok';
    msg.textContent = `Deleted ${style.name}`;
    const row = del.closest('tr');
    row.classList.add('row-out');
    await new Promise((r) => setTimeout(r, 350));
    await getHairstyles();
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});

// Status changes from either table. A final status moves the row from Active to History.
async function changeStatus(e) {
  const select = e.target.closest('select[data-status]');
  if (!select) return;
  const row = select.closest('tr');
  try {
    await api(`/api/bookings/${select.dataset.status}/status`, { status: select.value });
    if (row && (FINAL.includes(select.value) !== (row.closest('tbody').id === 'historyRows'))) {
      row.classList.add('row-out');
      await new Promise((r) => setTimeout(r, 350));
    }
    await Promise.all([getBookings(), getHistory()]);
  } catch (err) {
    alert(err.message);
    await Promise.all([getBookings(), getHistory()]);
  }
}
$('bookingRows').addEventListener('change', changeStatus);
$('historyRows').addEventListener('change', changeStatus);

// History, Barbers and Barber Notifications stay hidden until their button is pressed.
// Each button opens its section as a panel that slides in from the right. One at a time.
let openPanelId = '';
const panelButtons = () => $('staff').querySelectorAll('button[data-panel]');

function closePanel() {
  if (!openPanelId) return;
  const panel = $(openPanelId);
  const btn = $('staff').querySelector(`button[data-panel="${openPanelId}"]`);
  openPanelId = '';
  panel.classList.add('panel-out');
  $('panelBackdrop').classList.add('out');
  panelButtons().forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-expanded', 'false'); });
  document.body.classList.remove('panel-open');
  setTimeout(() => {
    if (openPanelId === panel.id) return; // reopened meanwhile
    panel.hidden = true;
    panel.classList.remove('panel-out');
    if (!openPanelId) {
      $('panelBackdrop').hidden = true;
      $('panelBackdrop').classList.remove('out');
    }
  }, 300);
  if (btn) btn.focus({ preventScroll: true });
}

function openPanel(id) {
  if (openPanelId === id) return closePanel();
  if (openPanelId) {
    const prev = $(openPanelId);
    prev.hidden = true;
    prev.classList.remove('panel-out');
  }
  openPanelId = id;
  const panel = $(id);
  panel.classList.remove('panel-out');
  panel.hidden = false;
  panel.scrollTop = 0;
  $('panelBackdrop').classList.remove('out');
  $('panelBackdrop').hidden = false;
  document.body.classList.add('panel-open');
  panelButtons().forEach((b) => {
    const on = b.dataset.panel === id;
    b.classList.toggle('on', on);
    b.setAttribute('aria-expanded', String(on));
  });
  panel.querySelector('.panel-close').focus({ preventScroll: true });
  for (const el of [panel, $('panelBackdrop')]) {
    el.classList.remove('opening');
    void el.offsetWidth;
    el.classList.add('opening');
    clearTimeout(el.openTimer);
    el.openTimer = setTimeout(() => el.classList.remove('opening'), 600);
  }
}

$('staff').querySelector('.panel-toggles').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-panel]');
  if (btn) openPanel(btn.dataset.panel);
});
$('staff').addEventListener('click', (e) => {
  if (e.target.closest('button[data-close]')) closePanel();
});
$('panelBackdrop').addEventListener('click', closePanel);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openPanelId && !$('photoDialog').open) closePanel();
});

$('historyTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-hstatus]');
  if (!btn) return;
  history.status = btn.dataset.hstatus;
  $('historyTabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  getHistory().catch((err) => alert(err.message));
});
$('historySort').addEventListener('change', (e) => {
  history.sort = e.target.value;
  getHistory().catch((err) => alert(err.message));
});

$('inboxPick').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-inbox]');
  if (!btn) return;
  inbox.id = btn.dataset.inbox;
  inbox.name = btn.dataset.name;
  $('inboxPick').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  openInbox().catch((err) => alert(err.message));
});
$('markRead').addEventListener('click', async () => {
  try {
    await api(`/api/notifications/stylists/${inbox.id}/read`, {});
    await Promise.all([openInbox(), getInboxPicker()]);
  } catch (err) {
    alert(err.message);
  }
});

async function showPhoto(e) {
  const btn = e.target.closest('button[data-photo]');
  if (!btn) return;
  try {
    const res = await api('/api/bookings/' + btn.dataset.photo);
    $('dialogImg').src = res.data.photo;
    $('dialogNotes').textContent = `${res.data.customer} - ${res.data.hairstyle}` + (res.data.notes ? `. Notes: ${res.data.notes}` : '');
    $('photoDialog').showModal();
  } catch (err) {
    alert(err.message);
  }
}
$('bookingRows').addEventListener('click', showPhoto);
$('historyRows').addEventListener('click', showPhoto);

$('barberForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const msg = $('barberMsg');
  try {
    const res = await api('/api/stylists', { name: form.name.value });
    msg.className = 'msg ok';
    msg.textContent = `Added ${res.data.name}`;
    form.reset();
    await Promise.all([getBarbers(), getInboxPicker()]);
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});

$('barberList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-remove]');
  if (!btn) return;
  if (!confirm(`Remove ${btn.dataset.name}? Their existing bookings stay, but customers can no longer pick them.`)) return;
  const msg = $('barberMsg');
  try {
    await api('/api/stylists/' + btn.dataset.remove, null, 'DELETE');
    msg.className = 'msg ok';
    msg.textContent = `Removed ${btn.dataset.name}`;
    await Promise.all([getBarbers(), getInboxPicker()]);
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});

$('styleForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const msg = $('styleMsg');
  try {
    const body = Object.fromEntries(new FormData(form));
    if (photoUpload) body.photoUpload = photoUpload;
    $('styleSubmit').disabled = true;
    const res = editingId
      ? await api('/api/hairstyles/' + editingId, body, 'PUT')
      : await api('/api/hairstyles', body);
    msg.className = 'msg ok';
    msg.textContent = editingId ? `Saved ${res.data.name}` : `Added ${res.data.name}`;
    form.price.disabled = false;
    setEditMode(null);
    await getHairstyles();
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  } finally {
    $('styleSubmit').disabled = false;
  }
});

$('styleFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const msg = $('styleMsg');
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) {
    msg.className = 'msg err';
    msg.textContent = 'Photo is too large (max 15 MB)';
    e.target.value = '';
    return;
  }
  try {
    photoUpload = await resizePhoto(file);
    msg.textContent = '';
    showStylePreview();
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
});
$('clearUpload').addEventListener('click', clearUpload);
$('styleForm').photo.addEventListener('input', showStylePreview);

$('day').value = todayPH();
getStatus();

// The PIN is asked every time the staff page opens; it is never saved in the browser.
showPinForm();

// If the browser restores this page from its back/forward cache, lock it again.
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  pin = '';
  $('pin').value = '';
  clearInterval(pollTimer);
  showPinForm();
});
