const $ = (id) => document.getElementById(id);
const state = { styles: [], category: '', styleId: '', stylist: '', time: '', photo: '', requestId: newRequestId() };

// One id per booking attempt. If the same request is sent twice (double click, retry after a
// network error), the server sees the same id and returns the first booking instead of a new one.
function newRequestId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

// The customer's name and mobile, kept only in this browser so their notifications
// can be shown again after a refresh. Never required.
const ME_KEY = 'cooltoCustomer';
const loadMe = () => {
  try {
    const me = JSON.parse(localStorage.getItem(ME_KEY));
    return me && me.name && me.mobile ? me : null;
  } catch { return null; }
};
const saveMe = (me) => { try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch { /* storage blocked */ } };
const forgetMe = () => { try { localStorage.removeItem(ME_KEY); } catch { /* storage blocked */ } };

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hours = (n) => (n === 1 ? '1 hr' : `${n} hrs`);
// "Others" has no fixed price; the barber quotes it at the salon.
const priceOf = (s) => (s.custom || !s.price ? 'Price at salon' : peso(s.price));
const ideaIcon = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

// Today's date in Philippine time, as YYYY-MM-DD.
function todayPH() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function formatDate(date) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

async function api(path, data) {
  const options = data
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
    : {};
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

const selectedStyle = () => state.styles.find((s) => s.id === state.styleId);

async function getHairstyles() {
  const res = await api('/api/hairstyles');
  // K-Pop first, featured looks at the front of their group, then by price.
  const order = (c) => res.categories.indexOf(c);
  state.styles = res.data.sort((a, b) => order(a.category) - order(b.category)
    || (a.custom ? 1 : 0) - (b.custom ? 1 : 0)
    || (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.price - b.price);
  $('tabs').innerHTML = ['', ...res.categories]
    .map((c) => `<button type="button" data-cat="${c}" class="${c === state.category ? 'on' : ''}">${c || 'All'}</button>`)
    .join('');
  renderStyles();
}

function renderStyles() {
  const list = state.styles.filter((s) => !state.category || s.category === state.category);
  $('styles').innerHTML = list.length
    ? list.map((s, i) => `
      <button type="button" class="style ${s.id === state.styleId ? 'on' : ''}" data-id="${s.id}" style="--i:${i}">
        <span class="img-wrap">
          ${s.photo
            ? `<img src="${esc(s.photo)}" alt="${esc(s.name)}" loading="lazy">`
            : `<span class="placeholder">${ideaIcon}<span>Your own idea</span></span>`}
          ${s.category === 'K-Pop' ? '<span class="tag">K-Pop</span>' : ''}
          <span class="check"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span>
        </span>
        <span class="style-info">
          <span class="style-name">${esc(s.name)}</span>
          <span class="style-meta">${priceOf(s)} &middot; ${s.custom ? 'about ' : ''}${hours(s.duration)}</span>
          ${s.description ? `<span class="style-desc">${esc(s.description)}</span>` : ''}
          ${s.credit ? `<span class="credit">Photo: ${esc(s.credit)}</span>` : ''}
        </span>
      </button>`).join('')
    : '<p class="muted">No hairstyles in this category</p>';
}

const initials = (name) => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

// Each new request gets a number; an answer that arrives after a newer request was sent is ignored.
const latest = { barbers: 0, slots: 0 };

// Loads every barber's free time for the chosen day, most available first.
async function getBarbers() {
  const ticket = ++latest.barbers;
  const date = $('date').value;
  if (!date) {
    $('barbers').innerHTML = '';
    state.stylist = '';
    return getSlots();
  }
  const params = new URLSearchParams({ date });
  if (state.styleId) params.set('hairstyleId', state.styleId);
  try {
    const res = await api('/api/availability?' + params);
    if (ticket !== latest.barbers) return;
    const keep = res.data.find((b) => b.name === state.stylist && b.open > 0);
    if (!keep) state.stylist = '';
    const freest = res.data[0] && res.data[0].open > 0 ? res.data[0].name : '';
    $('barbers').innerHTML = res.data.length
      ? res.data.map((b, i) => {
        const full = b.open === 0;
        const pct = Math.round((b.open / b.total) * 100);
        const level = pct >= 60 ? 'high' : pct >= 25 ? 'mid' : 'low';
        return `
        <button type="button" class="barber ${b.name === state.stylist ? 'on' : ''} ${full ? 'full' : ''} ${b.reason === 'closed' ? 'closed' : ''}" data-name="${esc(b.name)}" style="--i:${i}" ${full ? 'disabled' : ''}>
          ${b.name === freest ? '<span class="badge">Most available</span>' : ''}
          <span class="avatar">${esc(initials(b.name))}</span>
          <span class="barber-name">${esc(b.name)}</span>
          <span class="barber-open">${full ? (b.reason === 'closed' ? 'No times left' : 'Fully booked') : `${b.open} open time${b.open === 1 ? '' : 's'}`}</span>
          <span class="meter ${level}"><span style="width:${pct}%"></span></span>
          <span class="barber-next">${full ? (b.reason === 'closed' ? 'Pick another day' : 'Try another barber or day') : `Earliest: ${b.next}`}</span>
        </button>`;
      }).join('')
      : '<p class="muted">No barbers available yet.</p>';
  } catch (err) {
    if (ticket !== latest.barbers) return;
    $('barbers').innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
    state.stylist = '';
  }
  getSlots();
}

async function getSlots() {
  const ticket = ++latest.slots;
  state.time = '';
  const style = selectedStyle();
  const date = $('date').value;
  if (!style) {
    $('slotNote').textContent = 'Choose a hairstyle first to see open times.';
    $('slots').innerHTML = '';
    return updateSummary();
  }
  if (!date) {
    $('slotNote').textContent = 'Pick a date.';
    $('slots').innerHTML = '';
    return updateSummary();
  }
  if (!state.stylist) {
    const anyFree = $('barbers').querySelector('.barber:not(:disabled)');
    const dayOver = $('date').value === todayPH() && !anyFree;
    $('slotNote').textContent = anyFree ? 'Choose a barber to see their open times.'
      : dayOver ? "Today's booking hours are over. Please pick another date."
      : 'Every barber is fully booked on this day. Please pick another date.';
    $('slots').innerHTML = '';
    return updateSummary();
  }

  const params = new URLSearchParams({ date, stylist: state.stylist, hairstyleId: style.id });
  try {
    const res = await api('/api/slots?' + params);
    if (ticket !== latest.slots) return;
    const open = res.slots.filter((s) => s.available).length;
    $('slotNote').textContent = open
      ? `${style.name} takes ${hours(style.duration)}. Crossed-out times are taken.`
      : `${state.stylist} has no open times for this hairstyle. Try another barber or date.`;
    $('slots').innerHTML = res.slots
      .map((s, i) => `<button type="button" data-time="${s.time}" style="--i:${i}" ${s.available ? '' : 'disabled'}>${s.label}</button>`)
      .join('');
  } catch (err) {
    if (ticket !== latest.slots) return;
    $('slotNote').textContent = err.message;
    $('slots').innerHTML = '';
  }
  updateSummary();
}

// Sets a summary value and gives it a little bounce when it changes.
function setSum(id, value) {
  const el = $(id);
  if (el.textContent === value) return;
  el.textContent = value;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function updateSummary() {
  const style = selectedStyle();
  const date = $('date').value;
  setSum('sumStyle', style ? style.name : '-');
  setSum('sumStylist', state.stylist || '-');
  setSum('sumDate', date ? formatDate(date) : '-');
  setSum('sumTime', state.time
    ? $('slots').querySelector(`[data-time="${state.time}"]`).textContent
    : '-');
  setSum('sumPrice', style ? priceOf(style) : '-');
}

// Shrinks the photo before upload so it fits in one database record.
function resizePhoto(file, maxSize = 700) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error("Couldn't read that image"));
    img.src = URL.createObjectURL(file);
  });
}

$('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.category = btn.dataset.cat;
  $('tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  renderStyles();
});

$('styles').addEventListener('click', (e) => {
  const btn = e.target.closest('.style');
  if (!btn) return;
  state.styleId = btn.dataset.id;
  $('styles').querySelectorAll('.style').forEach((b) => b.classList.toggle('on', b === btn));
  const custom = selectedStyle() && selectedStyle().custom;
  $('details').notes.placeholder = custom
    ? 'Describe the hairstyle you want (or upload a photo below)'
    : 'e.g. keep the length, hair is colored';
  getBarbers();
});

$('slots').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  state.time = btn.dataset.time;
  $('slots').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  updateSummary();
});

$('barbers').addEventListener('click', (e) => {
  const btn = e.target.closest('.barber');
  if (!btn || btn.disabled) return;
  state.stylist = btn.dataset.name;
  $('barbers').querySelectorAll('.barber').forEach((b) => b.classList.toggle('on', b === btn));
  getSlots();
});

$('date').addEventListener('change', getBarbers);

$('photoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) {
    $('msg').className = 'msg err';
    $('msg').textContent = 'Photo is too large (max 15 MB)';
    e.target.value = '';
    return;
  }
  try {
    state.photo = await resizePhoto(file);
    $('previewImg').src = state.photo;
    $('preview').hidden = false;
  } catch (err) {
    $('msg').className = 'msg err';
    $('msg').textContent = err.message;
  }
});

$('removePhoto').addEventListener('click', () => {
  state.photo = '';
  $('photoInput').value = '';
  $('preview').hidden = true;
});

$('bookBtn').addEventListener('click', async () => {
  const msg = $('msg');
  const form = $('details');
  if (!state.styleId) return showError('Choose a hairstyle');
  if (!state.stylist) return showError('Choose a barber');
  if (!state.time) return showError('Pick a time');
  if (selectedStyle().custom && !form.notes.value.trim() && !state.photo) {
    form.notes.focus();
    return showError('For "Others", describe the hairstyle you want or add a photo');
  }

  const btn = $('bookBtn');
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = 'Saving...';
  try {
    const res = await api('/api/bookings', {
      hairstyleId: state.styleId,
      stylist: state.stylist,
      date: $('date').value,
      time: state.time,
      customer: form.customer.value,
      mobile: form.mobile.value,
      notes: form.notes.value,
      photo: state.photo,
      requestId: state.requestId,
    });
    state.requestId = newRequestId();
    const me = { name: form.customer.value.trim(), mobile: form.mobile.value.trim() };
    saveMe(me);
    showConfirmation(res.data);
    try {
      const notes = await fetchMyNotes(me);
      const confirmation = notes.data.find((n) => n.bookingId === res.data.id && n.type === 'booking-confirmed');
      if (confirmation) showToast(confirmation.title, confirmation.message);
      setBell(notes.unread);
    } catch { /* the booking is saved; the notification can still be opened from the bell */ }
  } catch (err) {
    showError(err.message);
    if (err.message.includes('already booked')) getBarbers();
  } finally {
    btn.disabled = false;
  }

  function showError(text) {
    msg.className = 'msg err';
    msg.textContent = text;
  }
});

// ---------- Customer notifications ----------

async function fetchMyNotes(me) {
  return api('/api/my/notifications', { name: me.name, mobile: me.mobile });
}

function setBell(unread) {
  $('bellCount').hidden = !unread;
  $('bellCount').textContent = unread;
  $('bellBtn').classList.toggle('has-new', unread > 0);
}

async function refreshBell() {
  const me = loadMe();
  if (!me) return setBell(0);
  try {
    const res = await fetchMyNotes(me);
    setBell(res.unread);
  } catch {
    setBell(0);
  }
}

function showToast(title, message) {
  $('toastTitle').textContent = title;
  $('toastMsg').textContent = message;
  $('toast').hidden = false;
  $('toast').classList.remove('out');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    $('toast').classList.add('out');
    setTimeout(() => { $('toast').hidden = true; }, 400);
  }, 7000);
}

function renderMyNotes(list) {
  $('myNotesList').innerHTML = list.length
    ? list.map((n, i) => `
      <li class="note-item ${n.read ? '' : 'unread'}" style="--i:${Math.min(i, 12)}">
        <span class="dot" aria-hidden="true"></span>
        <div>
          <p class="note-msg">${esc(n.message)}</p>
          <p class="note-meta">Ref ${esc(n.details.ref)} · ${esc(n.details.service)} with ${esc(n.details.stylist)} · ${new Date(n.createdAt).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
        </div>
      </li>`).join('')
    : '<li class="muted note-empty">No notifications yet</li>';
}

async function openMyNotes() {
  const me = loadMe();
  $('lookupMsg').textContent = '';
  if (!me) {
    $('lookupForm').hidden = false;
    $('myNotes').hidden = true;
  } else {
    try {
      const res = await fetchMyNotes(me);
      renderMyNotes(res.data);
      $('lookupForm').hidden = true;
      $('myNotes').hidden = false;
      if (res.unread) {
        await api('/api/my/notifications/read', { name: me.name, mobile: me.mobile });
        setBell(0);
      }
    } catch (err) {
      forgetMe();
      $('lookupForm').hidden = false;
      $('myNotes').hidden = true;
      $('lookupMsg').className = 'msg err';
      $('lookupMsg').textContent = err.message;
    }
  }
  if (!$('notesDialog').open) $('notesDialog').showModal();
}

$('bellBtn').addEventListener('click', openMyNotes);
$('lookupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const me = { name: e.target.name.value.trim(), mobile: e.target.mobile.value.trim() };
  try {
    await fetchMyNotes(me);
    saveMe(me);
    await openMyNotes();
  } catch (err) {
    $('lookupMsg').className = 'msg err';
    $('lookupMsg').textContent = err.message;
  }
});
$('forgetMe').addEventListener('click', () => {
  forgetMe();
  setBell(0);
  openMyNotes();
});

function showConfirmation(b) {
  $('summary').innerHTML = `
    <svg class="done-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-15"/></svg>
    <h2>You're booked!</h2>
    <p class="small muted">Reference number</p>
    <p class="ref">${esc(b.id)}</p>
    <dl>
      <dt>Name</dt><dd>${esc(b.customer)}</dd>
      <dt>Hairstyle</dt><dd>${esc(b.hairstyle)}</dd>
      <dt>Barber</dt><dd>${esc(b.stylist)}</dd>
      <dt>Date</dt><dd>${formatDate(b.date)}</dd>
      <dt>Time</dt><dd>${$('sumTime').textContent}</dd>
      <dt>Price</dt><dd>${b.price ? peso(b.price) : 'Price at salon'}</dd>
    </dl>
    <p class="small muted">Please arrive 10 minutes early. Show this reference number at the counter.</p>
    <button type="button" onclick="location.reload()">Book Another</button>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Open on today, or on the next working day once today's last start time (5:00 PM) has passed. Closed Sundays.
function firstBookableDay() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const d = new Date(now.toISOString().slice(0, 10) + 'T00:00:00Z');
  if (now.getUTCHours() >= 17) d.setUTCDate(d.getUTCDate() + 1);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
$('date').min = todayPH();
$('date').value = firstBookableDay();
refreshBell();
getHairstyles().then(getBarbers).catch((err) => {
  $('styles').innerHTML = `<p class="msg err">Could not load hairstyles: ${esc(err.message)}</p>`;
});
