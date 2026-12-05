const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const seed = require('./seed');
const { DEFAULT_STYLISTS } = require('./schedule');

// Firestore is used when a service account key is available (env var or serviceAccountKey.json).
// Without one, data is kept in memory so the app can still be run locally.
let firestore = null;
let projectId = null;
const mem = { hairstyles: [], bookings: [], stylists: [], notifications: [], requests: {}, images: {} };

// Statuses that end an appointment. Bookings with these move from Active Appointments to Appointment History.
const FINAL_STATUSES = ['done', 'cancelled', 'no-show'];

function loadKey() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    // Accept the JSON as-is or base64 encoded (easier to paste into some dashboards).
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    return JSON.parse(text);
  }
  const file = path.join(__dirname, '..', 'serviceAccountKey.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  return null;
}

async function connect() {
  const key = loadKey();
  if (key) {
    initializeApp({ credential: cert(key) });
    firestore = getFirestore();
    projectId = key.project_id;
    await firestore.collection('hairstyles').limit(1).get();
    console.log('Connected to Firestore, project:', projectId);
  } else {
    console.warn('No Firebase key found, using in-memory data (resets on restart)');
  }

  // First run: add the starting barbers. Removed barbers stay in the database (inactive), so this only runs once.
  const anyStylist = firestore
    ? !(await firestore.collection('stylists').limit(1).get()).empty
    : mem.stylists.length > 0;
  if (!anyStylist) {
    for (const name of DEFAULT_STYLISTS) await addStylist(name);
    console.log('Added starting barbers');
  }

  if ((await getHairstyles()).length === 0) {
    await seed({ addHairstyle, createBooking });
    console.log('Loaded sample hairstyles and bookings');
  } else {
    const added = await seed.addMissingStyles({ seedNameUsed, addHairstyle });
    if (added) console.log(`Added ${added} missing hairstyle(s)`);
  }
}

function status() {
  return firestore
    ? { engine: 'Cloud database', connected: true }
    : { engine: 'Local memory', connected: true };
}

const validId = (id) => typeof id === 'string' && id.length > 0 && id.length < 100 && !id.includes('/');
const withId = (doc) => (doc.exists ? { id: doc.id, ...doc.data() } : null);

function newRef() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (const b of crypto.randomBytes(5)) code += chars[b % chars.length];
  return 'MH-' + code;
}

// Deleted hairstyles stay in the database (deleted: true) but are hidden everywhere.
async function getHairstyles({ includeDeleted = false } = {}) {
  let list;
  if (firestore) {
    const snap = await firestore.collection('hairstyles').get();
    list = snap.docs.map(withId);
  } else {
    list = [...mem.hairstyles];
  }
  if (!includeDeleted) list = list.filter((h) => !h.deleted);
  return list.sort((a, b) => a.category.localeCompare(b.category) || a.price - b.price);
}

async function getHairstyle(id) {
  if (!validId(id)) return null;
  let style;
  if (firestore) style = withId(await firestore.collection('hairstyles').doc(id).get());
  else style = mem.hairstyles.find((h) => h.id === id) || null;
  return style && !style.deleted ? style : null;
}

async function findHairstyleByName(name) {
  const all = await getHairstyles();
  return all.find((h) => h.name.toLowerCase() === name.toLowerCase()) || null;
}

// True if a starting hairstyle with this name was ever added, even if staff later renamed or
// deleted it. Stops the startup check from adding it back.
async function seedNameUsed(name) {
  const all = await getHairstyles({ includeDeleted: true });
  const n = name.toLowerCase();
  return all.some((h) => h.name.toLowerCase() === n || (h.originalName || '').toLowerCase() === n);
}

// Updates a hairstyle. When it is renamed for the first time, the old name is kept as originalName.
async function updateHairstyle(id, changes) {
  const current = await getHairstyle(id);
  if (!current) return null;
  const update = { ...changes, updatedAt: new Date().toISOString() };
  if (changes.name && changes.name !== current.name && !current.originalName) update.originalName = current.name;
  if (firestore) await firestore.collection('hairstyles').doc(id).update(update);
  else Object.assign(mem.hairstyles.find((h) => h.id === id), update);
  return { ...current, ...update };
}

async function deleteHairstyle(id) {
  const current = await getHairstyle(id);
  if (!current) return null;
  const update = { deleted: true, deletedAt: new Date().toISOString() };
  if (firestore) await firestore.collection('hairstyles').doc(id).update(update);
  else Object.assign(mem.hairstyles.find((h) => h.id === id), update);
  return { ...current, ...update };
}

// ---------- Uploaded hairstyle photos ----------
// Stored as their own documents ("images" collection) so the hairstyle list stays small.
// Each is served at /api/images/<id>.

async function saveImage(type, base64) {
  const id = crypto.randomBytes(12).toString('hex');
  const item = { type, data: base64, createdAt: new Date().toISOString() };
  if (firestore) await firestore.collection('images').doc(id).set(item);
  else mem.images[id] = item;
  return id;
}

async function getImage(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) return null;
  if (firestore) {
    const doc = await firestore.collection('images').doc(id).get();
    return doc.exists ? doc.data() : null;
  }
  return mem.images[id] || null;
}

async function deleteImage(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) return;
  if (firestore) await firestore.collection('images').doc(id).delete();
  else delete mem.images[id];
}

async function addHairstyle(data) {
  const item = { ...data, createdAt: new Date().toISOString() };
  if (firestore) {
    const ref = await firestore.collection('hairstyles').add(item);
    return { id: ref.id, ...item };
  }
  const saved = { id: crypto.randomBytes(10).toString('hex'), ...item };
  mem.hairstyles.push(saved);
  return saved;
}

async function getBookings({ date, stylist } = {}) {
  let list;
  if (firestore) {
    let query = firestore.collection('bookings');
    if (date) query = query.where('date', '==', date);
    if (stylist) query = query.where('stylist', '==', stylist);
    if (!date && !stylist) query = query.orderBy('createdAt', 'desc').limit(100);
    const snap = await query.get();
    list = snap.docs.map(withId);
  } else {
    list = mem.bookings.filter((b) => (!date || b.date === date) && (!stylist || b.stylist === stylist));
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

async function getBooking(id) {
  if (!validId(id)) return null;
  if (firestore) return withId(await firestore.collection('bookings').doc(id).get());
  return mem.bookings.find((b) => b.id === id) || null;
}

// Saves the booking only if isFree(existing bookings of that stylist on that date) returns true.
// In Firestore this runs in a transaction so two customers can't take the same slot.
// Returns null if the slot was taken.
//
// Options:
//   requestId - a key the browser sends with each booking attempt. If a booking was already saved
//               with this key (the request was retried), that booking is returned with replayed: true
//               and nothing new is saved.
//   notify    - function(savedBooking) returning notifications to save in the same transaction,
//               so a notification exists only if its booking was saved, and only once.
async function createBooking(data, isFree = () => true, { requestId, notify } = {}) {
  const now = new Date().toISOString();
  const booking = { ...data, status: 'booked', createdAt: now, statusHistory: [{ status: 'booked', at: now }] };
  if (requestId) booking.requestId = requestId;

  if (!firestore) {
    if (requestId && mem.requests[requestId]) {
      return { ...mem.bookings.find((b) => b.id === mem.requests[requestId]), replayed: true };
    }
    const existing = mem.bookings.filter((b) => b.date === data.date && b.stylist === data.stylist);
    if (!isFree(existing)) return null;
    const saved = { id: newRef(), ...booking };
    mem.bookings.push(saved);
    if (requestId) mem.requests[requestId] = saved.id;
    for (const n of notify ? notify(saved) : []) {
      if (!mem.notifications.some((x) => x.id === n.id)) mem.notifications.push({ ...n, createdAt: now, read: false });
    }
    return saved;
  }

  const col = firestore.collection('bookings');
  return firestore.runTransaction(async (tx) => {
    // Reads first (Firestore requires all reads before writes in a transaction).
    const reqRef = requestId ? firestore.collection('bookingRequests').doc(requestId) : null;
    if (reqRef) {
      const prior = await tx.get(reqRef);
      if (prior.exists) {
        const old = await tx.get(col.doc(prior.data().bookingId));
        if (old.exists) return { ...withId(old), replayed: true };
      }
    }
    const snap = await tx.get(col.where('date', '==', data.date).where('stylist', '==', data.stylist));
    if (!isFree(snap.docs.map(withId))) return null;

    const ref = col.doc(newRef());
    const saved = { id: ref.id, ...booking };
    tx.create(ref, booking);
    if (reqRef) tx.set(reqRef, { bookingId: ref.id, createdAt: now });
    // Notification ids are built from the booking id, so the same notification can't be saved twice.
    for (const n of notify ? notify(saved) : []) {
      const { id, ...fields } = n;
      tx.create(firestore.collection('notifications').doc(id), { ...fields, createdAt: now, read: false });
    }
    return saved;
  });
}

// Active appointments: still "booked". Optional date filter.
async function getActiveBookings({ date } = {}) {
  let list;
  if (firestore) {
    let query = firestore.collection('bookings').where('status', '==', 'booked');
    if (date) query = query.where('date', '==', date);
    list = (await query.get()).docs.map(withId);
  } else {
    list = mem.bookings.filter((b) => b.status === 'booked' && (!date || b.date === date));
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

// Appointment history: bookings with a final status, read from the database.
// status: 'done' | 'cancelled' | 'no-show' | undefined (all). sort: 'desc' (newest first) or 'asc'.
async function getHistoryBookings({ status, sort = 'desc' } = {}) {
  const statuses = status ? [status] : FINAL_STATUSES;
  let list;
  if (firestore) {
    const snap = await firestore.collection('bookings').where('status', 'in', statuses).get();
    list = snap.docs.map(withId);
  } else {
    list = mem.bookings.filter((b) => statuses.includes(b.status));
  }
  const dir = sort === 'asc' ? 1 : -1;
  return list.sort((a, b) => dir * (a.date.localeCompare(b.date) || a.time.localeCompare(b.time)));
}

// Changes a booking's status. The record is never deleted; the change is added to statusHistory
// and statusChangedAt is set, so history keeps when the appointment ended.
async function setStatus(id, value) {
  if (!validId(id)) return null;
  const now = new Date().toISOString();
  if (firestore) {
    const ref = firestore.collection('bookings').doc(id);
    return firestore.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const current = doc.data();
      if (current.status === value) return withId(doc);
      const statusHistory = [...(current.statusHistory || [{ status: current.status, at: current.createdAt }]), { status: value, at: now }];
      const changes = { status: value, updatedAt: now, statusChangedAt: now, statusHistory };
      tx.update(ref, changes);
      return { id, ...current, ...changes };
    });
  }
  const booking = mem.bookings.find((b) => b.id === id);
  if (!booking) return null;
  if (booking.status === value) return booking;
  booking.statusHistory = [...(booking.statusHistory || [{ status: booking.status, at: booking.createdAt }]), { status: value, at: now }];
  booking.status = value;
  booking.updatedAt = now;
  booking.statusChangedAt = now;
  return booking;
}

// ---------- Notifications ----------
// Each notification: { recipientType: 'stylist' | 'customer', recipientId, bookingId, type, title, message, details, createdAt, read }
// recipientId is the barber's id for barbers, and the customer's mobile number for customers.

async function getNotifications(recipientType, recipientId) {
  let list;
  if (firestore) {
    const snap = await firestore.collection('notifications')
      .where('recipientType', '==', recipientType).where('recipientId', '==', recipientId).get();
    list = snap.docs.map(withId);
  } else {
    list = mem.notifications.filter((n) => n.recipientType === recipientType && n.recipientId === recipientId);
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Unread counts per barber id.
async function unreadStylistCounts() {
  let list;
  if (firestore) {
    const snap = await firestore.collection('notifications')
      .where('recipientType', '==', 'stylist').where('read', '==', false).get();
    list = snap.docs.map((doc) => doc.data());
  } else {
    list = mem.notifications.filter((n) => n.recipientType === 'stylist' && !n.read);
  }
  const counts = {};
  for (const n of list) counts[n.recipientId] = (counts[n.recipientId] || 0) + 1;
  return counts;
}

// Bookings made with a mobile number (used to check a customer's name + phone).
async function getBookingsByMobile(mobile) {
  if (firestore) {
    const snap = await firestore.collection('bookings').where('mobile', '==', mobile).get();
    return snap.docs.map(withId);
  }
  return mem.bookings.filter((b) => b.mobile === mobile);
}

async function markNotificationIdsRead(ids) {
  const now = new Date().toISOString();
  if (firestore) {
    for (let i = 0; i < ids.length; i += 400) {
      const batch = firestore.batch();
      ids.slice(i, i + 400).forEach((id) => batch.update(firestore.collection('notifications').doc(id), { read: true, readAt: now }));
      await batch.commit();
    }
    return ids.length;
  }
  let count = 0;
  for (const n of mem.notifications) {
    if (ids.includes(n.id) && !n.read) {
      n.read = true;
      n.readAt = now;
      count++;
    }
  }
  return count;
}

async function markNotificationsRead(recipientType, recipientId) {
  const now = new Date().toISOString();
  if (firestore) {
    const snap = await firestore.collection('notifications')
      .where('recipientType', '==', recipientType).where('recipientId', '==', recipientId).get();
    const unread = snap.docs.filter((doc) => !doc.data().read);
    for (let i = 0; i < unread.length; i += 400) {
      const batch = firestore.batch();
      unread.slice(i, i + 400).forEach((doc) => batch.update(doc.ref, { read: true, readAt: now }));
      await batch.commit();
    }
    return unread.length;
  }
  let count = 0;
  for (const n of mem.notifications) {
    if (n.recipientType === recipientType && n.recipientId === recipientId && !n.read) {
      n.read = true;
      n.readAt = now;
      count++;
    }
  }
  return count;
}

// ---------- Barbers (stored in the "stylists" collection) ----------

async function getStylists() {
  let list;
  if (firestore) {
    const snap = await firestore.collection('stylists').where('active', '==', true).get();
    list = snap.docs.map(withId);
  } else {
    list = mem.stylists.filter((s) => s.active);
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

async function addStylist(name) {
  const item = { name, active: true, createdAt: new Date().toISOString() };
  if (firestore) {
    const ref = await firestore.collection('stylists').add(item);
    return { id: ref.id, ...item };
  }
  const saved = { id: crypto.randomBytes(10).toString('hex'), ...item };
  mem.stylists.push(saved);
  return saved;
}

// Marks a barber inactive instead of deleting, so their past bookings still make sense.
async function removeStylist(id) {
  if (!validId(id)) return null;
  if (firestore) {
    const ref = firestore.collection('stylists').doc(id);
    const doc = await ref.get();
    if (!doc.exists || !doc.data().active) return null;
    await ref.update({ active: false, removedAt: new Date().toISOString() });
    return { id, ...doc.data(), active: false };
  }
  const s = mem.stylists.find((x) => x.id === id && x.active);
  if (!s) return null;
  s.active = false;
  return s;
}

module.exports = {
  saveImage, getImage, deleteImage,
  updateHairstyle, deleteHairstyle,
  FINAL_STATUSES, getActiveBookings, getHistoryBookings,
  getNotifications, unreadStylistCounts, markNotificationsRead, markNotificationIdsRead, getBookingsByMobile,
  getStylists, addStylist, removeStylist,
  connect, status, getHairstyles, getHairstyle, findHairstyleByName, addHairstyle,
  getBookings, getBooking, createBooking, setStatus,
};
