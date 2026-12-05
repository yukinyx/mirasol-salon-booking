const express = require('express');
const db = require('./db');
const { checkDate, isFree, slotsFor, hourOf, label, CLOSE, nowPH } = require('./schedule');

const router = express.Router();
const CATEGORIES = ['K-Pop', 'Others'];
const STATUSES = ['booked', 'done', 'cancelled', 'no-show'];
const MAX_PHOTO_LENGTH = 700000; // about 500 KB of JPEG, keeps each database record under 1 MB

const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';
const text = (v) => (typeof v === 'string' ? v.trim() : '');

function badRequest(res, errors) {
  return res.status(400).json({ error: errors[0], errors });
}

const normalizeMobile = (v) => text(v).replace(/[\s-]/g, '');
const validMobile = (m) => /^(09|\+639)\d{9}$/.test(m);
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

// "2026-12-02" -> "Wed, Dec 2, 2026"
function prettyDate(date) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-PH', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

// The two notifications for a new booking: one for the assigned barber, one for the customer.
// Ids come from the booking reference, so each can only ever be saved once.
function bookingNotifications(b, stylistId) {
  const when = { date: prettyDate(b.date), time: label(b.time) };
  const details = {
    ref: b.id, customer: b.customer, stylist: b.stylist, service: b.hairstyle,
    date: b.date, time: b.time, prettyDate: when.date, prettyTime: when.time,
  };
  return [
    {
      id: `${b.id}-stylist`,
      recipientType: 'stylist',
      recipientId: stylistId,
      bookingId: b.id,
      type: 'new-appointment',
      title: 'New appointment',
      message: `You have received a new appointment! ${b.customer} has booked ${b.hairstyle} on ${when.date} at ${when.time}.`,
      details,
    },
    {
      id: `${b.id}-customer`,
      recipientType: 'customer',
      recipientId: b.mobile,
      bookingId: b.id,
      type: 'booking-confirmed',
      title: 'Appointment booked',
      message: `Your appointment has been successfully booked! Your appointment with ${b.stylist} is scheduled for ${when.date} at ${when.time}.`,
      details,
    },
  ];
}

const stylistNames = async () => (await db.getStylists()).map((s) => s.name);

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function requirePin(req, res, next) {
  const pin = process.env.ADMIN_PIN || '1234';
  if (req.get('x-admin-pin') !== pin) return res.status(401).json({ error: 'Wrong or missing staff PIN' });
  next();
}

// Hides customer contact details and the uploaded photo from public responses.
function publicBooking(b) {
  return {
    id: b.id, hairstyle: b.hairstyle, stylist: b.stylist, date: b.date, time: b.time,
    duration: b.duration, price: b.price, customer: b.customer, status: b.status,
  };
}

router.get('/hairstyles', wrap(async (_req, res) => {
  const [data, stylists] = await Promise.all([db.getHairstyles(), stylistNames()]);
  res.status(200).json({ count: data.length, categories: CATEGORIES, stylists, data });
}));

router.get('/hairstyles/:id', wrap(async (req, res) => {
  const style = await db.getHairstyle(req.params.id);
  if (!style) return res.status(404).json({ error: 'Hairstyle not found' });
  res.status(200).json({ data: style });
}));

// Checks a hairstyle form. "existing" is the hairstyle being edited (undefined when adding).
// Photos can be an https:// link or one of the site's own images (/img/...). The "Others" choice
// has no fixed price and no photo, so those two fields are not required for it.
const UPLOAD = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_UPLOAD_LENGTH = 700000; // about 500 KB of image, well under the 1 MB database record limit
const uploadedId = (photo) => ((photo || '').match(/^\/api\/images\/([a-f0-9]{24})$/) || [])[1];

function checkHairstyle(body, existing) {
  const errors = [];
  const custom = Boolean(existing && existing.custom);
  const name = text(body.name);
  const price = Number(body.price);
  const duration = Number(body.duration);
  const upload = text(body.photoUpload);
  // An uploaded photo replaces the link field.
  const photo = upload ? '' : text(body.photo);

  if (!name) errors.push('Name is required');
  else if (name.length > 50) errors.push('Name is too long (max 50 characters)');
  if (!CATEGORIES.includes(body.category)) errors.push('Pick a valid category');
  if (!custom) {
    if (isBlank(body.price)) errors.push('Price is required');
    else if (!Number.isFinite(price) || price <= 0) errors.push('Price must be greater than 0');
  }
  if (isBlank(body.duration)) errors.push('Duration is required');
  else if (!Number.isInteger(duration) || duration < 1 || duration > 4) errors.push('Duration must be 1 to 4 hours');
  if (upload) {
    if (upload.length > MAX_UPLOAD_LENGTH) errors.push('Uploaded photo is too large');
    else if (!UPLOAD.test(upload)) errors.push('Uploaded photo must be a JPG, PNG or WEBP image');
  } else if (!photo) {
    if (!custom) errors.push('Add a photo: upload one or paste a photo link');
  } else if (!/^https:\/\/\S+$/.test(photo) && !/^\/img\/[\w.-]+$/.test(photo) && !uploadedId(photo)) {
    errors.push('Photo URL must start with https://');
  }

  const data = {
    name,
    category: body.category,
    price: custom ? 0 : Math.round(price),
    duration,
    photo,
    description: text(body.description).slice(0, 120),
    credit: text(body.credit).slice(0, 80),
  };
  return { errors, data, upload };
}

// Saves an uploaded photo (already checked) and returns its address on this site.
async function storeUpload(upload) {
  const [, type, base64] = upload.match(UPLOAD);
  return `/api/images/${await db.saveImage('image/' + type, base64)}`;
}

router.get('/images/:id', wrap(async (req, res) => {
  const image = await db.getImage(req.params.id);
  if (!image) return res.status(404).json({ error: 'Image not found' });
  // Each upload gets a new address, so browsers can keep it cached.
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type(image.type).send(Buffer.from(image.data, 'base64'));
}));

router.post('/hairstyles', requirePin, wrap(async (req, res) => {
  const { errors, data, upload } = checkHairstyle(req.body || {});
  if (errors.length) return badRequest(res, errors);
  if (await db.findHairstyleByName(data.name)) {
    return res.status(409).json({ error: `${data.name} is already on the list` });
  }
  if (upload) data.photo = await storeUpload(upload);
  const saved = await db.addHairstyle(data);
  res.status(201).json({ data: saved });
}));

// Edit a hairstyle. Past bookings keep the name and price they were booked with.
router.put('/hairstyles/:id', requirePin, wrap(async (req, res) => {
  const existing = await db.getHairstyle(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Hairstyle not found' });
  const { errors, data, upload } = checkHairstyle(req.body || {}, existing);
  if (errors.length) return badRequest(res, errors);
  const sameName = await db.findHairstyleByName(data.name);
  if (sameName && sameName.id !== existing.id) {
    return res.status(409).json({ error: `${data.name} is already on the list` });
  }
  const oldPhoto = existing.photo; // read before updating
  if (upload) data.photo = await storeUpload(upload);
  const saved = await db.updateHairstyle(existing.id, data);
  // Remove the old uploaded photo if it was replaced.
  const oldId = uploadedId(oldPhoto);
  if (oldId && oldPhoto !== saved.photo) await db.deleteImage(oldId);
  res.status(200).json({ data: saved });
}));

// Delete a hairstyle: customers can no longer pick it. Existing bookings are not changed.
router.delete('/hairstyles/:id', requirePin, wrap(async (req, res) => {
  const removed = await db.deleteHairstyle(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Hairstyle not found' });
  res.status(200).json({ data: { id: removed.id, name: removed.name } });
}));

// ---------- Barbers ----------

router.get('/stylists', wrap(async (_req, res) => {
  const data = await db.getStylists();
  res.status(200).json({ count: data.length, data: data.map(({ id, name }) => ({ id, name })) });
}));

router.post('/stylists', requirePin, wrap(async (req, res) => {
  const name = text((req.body || {}).name).replace(/\s+/g, ' ');
  if (!name) return badRequest(res, ['Barber name is required']);
  if (name.length < 2 || name.length > 40) return badRequest(res, ['Barber name must be 2 to 40 characters']);
  if (!/^[\p{L}\p{M}0-9 .'-]+$/u.test(name)) return badRequest(res, ["Barber name can only use letters, numbers, spaces, . ' and -"]);
  const existing = await stylistNames();
  if (existing.some((n) => n.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: `${name} is already a barber` });
  }
  const saved = await db.addStylist(name);
  res.status(201).json({ data: { id: saved.id, name: saved.name } });
}));

router.delete('/stylists/:id', requirePin, wrap(async (req, res) => {
  const all = await db.getStylists();
  if (all.length <= 1 && all[0] && all[0].id === req.params.id) {
    return badRequest(res, ["Can't remove the last barber"]);
  }
  const removed = await db.removeStylist(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Barber not found' });
  res.status(200).json({ data: { id: removed.id, name: removed.name } });
}));

// How many open start times each barber has on a date, most available first.
router.get('/availability', wrap(async (req, res) => {
  const { date, hairstyleId } = req.query;
  const dateError = checkDate(date);
  if (dateError) return badRequest(res, [dateError]);

  let duration = 1;
  if (hairstyleId) {
    const style = await db.getHairstyle(String(hairstyleId));
    if (!style) return res.status(404).json({ error: 'Hairstyle not found' });
    duration = style.duration;
  }
  const [stylists, bookings] = await Promise.all([db.getStylists(), db.getBookings({ date })]);
  const data = stylists.map((s) => {
    const mine = bookings.filter((b) => b.stylist === s.name);
    const slots = slotsFor(date, duration, mine);
    const open = slots.filter((x) => x.available);
    // No open times: "full" if bookings fill the day, "closed" if the times have simply passed (today, after hours).
    const reason = open.length ? null : (mine.some((b) => b.status !== 'cancelled') ? 'full' : 'closed');
    return { id: s.id, name: s.name, open: open.length, total: slots.length, next: open[0] ? open[0].label : null, reason };
  }).sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
  res.status(200).json({ date, duration, data });
}));

router.get('/slots', wrap(async (req, res) => {
  const { date, stylist, hairstyleId } = req.query;
  const dateError = checkDate(date);
  if (dateError) return badRequest(res, [dateError]);
  if (!(await stylistNames()).includes(stylist)) return badRequest(res, ['Pick a barber']);

  let duration = 1;
  if (hairstyleId) {
    const style = await db.getHairstyle(String(hairstyleId));
    if (!style) return res.status(404).json({ error: 'Hairstyle not found' });
    duration = style.duration;
  }
  const bookings = await db.getBookings({ date, stylist });
  res.status(200).json({ date, stylist, duration, slots: slotsFor(date, duration, bookings) });
}));

router.post('/bookings', wrap(async (req, res) => {
  const body = req.body || {};
  const errors = [];
  const customer = text(body.customer);
  const mobile = normalizeMobile(body.mobile);
  const photo = text(body.photo);
  const requestId = text(body.requestId);
  if (requestId && !REQUEST_ID.test(requestId)) return badRequest(res, ['Invalid request id']);

  if (isBlank(body.hairstyleId)) errors.push('Choose a hairstyle');
  if (!(await stylistNames()).includes(body.stylist)) errors.push('Pick a barber');
  const dateError = checkDate(body.date);
  if (dateError) errors.push(dateError);
  if (!/^\d{2}:00$/.test(text(body.time))) errors.push('Pick a time');
  if (!customer) errors.push('Name is required');
  else if (customer.length > 60) errors.push('Name is too long (max 60 characters)');
  if (!mobile) errors.push('Mobile number is required');
  else if (!validMobile(mobile)) errors.push('Mobile number should look like 09171234567');
  if (photo && !/^data:image\/(jpeg|png|webp);base64,/.test(photo)) errors.push('Reference photo must be a JPG, PNG or WEBP image');
  else if (photo.length > MAX_PHOTO_LENGTH) errors.push('Reference photo is too large');
  if (errors.length) return badRequest(res, errors);

  const style = await db.getHairstyle(String(body.hairstyleId));
  if (!style) return res.status(404).json({ error: 'Hairstyle not found' });
  const stylist = (await db.getStylists()).find((s) => s.name === body.stylist);
  if (!stylist) return badRequest(res, ['Pick a barber']);

  if (style.custom && !text(body.notes) && !photo) {
    return badRequest(res, ['For "Others", describe the hairstyle you want in the notes or upload a reference photo']);
  }

  const start = hourOf(body.time);
  const now = nowPH();
  if (start < 9 || start + style.duration > CLOSE) {
    return badRequest(res, [`${style.name} takes ${style.duration} hour(s) and must finish by 6:00 PM`]);
  }
  if (body.date === now.date && start <= now.hour) {
    return badRequest(res, ['That time has already passed']);
  }

  const booking = await db.createBooking({
    customer,
    mobile,
    stylist: body.stylist,
    date: body.date,
    time: body.time,
    hairstyleId: style.id,
    hairstyle: style.name,
    price: style.price,
    duration: style.duration,
    notes: text(body.notes).slice(0, 300),
    photo,
  }, (existing) => isFree(existing, body.time, style.duration), {
    requestId: requestId || undefined,
    notify: (saved) => bookingNotifications(saved, stylist.id),
  });

  if (!booking) {
    return res.status(409).json({ error: `${body.stylist} is already booked at that time. Pick another slot.` });
  }
  // A retried request gets the booking it already made, with 200 instead of 201.
  res.status(booking.replayed ? 200 : 201).json({ data: publicBooking(booking), replayed: Boolean(booking.replayed) });
}));

const withoutPhoto = ({ photo, ...b }) => ({ ...b, hasPhoto: Boolean(photo) });

// view=active  -> only bookings still "booked" (optionally for one date)
// view=history -> done / cancelled / no-show bookings; status= filters one of them, sort=asc|desc (default desc)
// no view      -> every booking for the date (original behavior)
router.get('/bookings', requirePin, wrap(async (req, res) => {
  const { date, view, status, sort } = req.query;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(res, ['Date must be in YYYY-MM-DD format']);

  if (view === 'history') {
    if (status && !db.FINAL_STATUSES.includes(status)) return badRequest(res, [`Status must be one of: ${db.FINAL_STATUSES.join(', ')}`]);
    if (sort && !['asc', 'desc'].includes(sort)) return badRequest(res, ['Sort must be asc or desc']);
    const [list, all] = await Promise.all([
      db.getHistoryBookings({ status, sort }),
      status ? db.getHistoryBookings({}) : null,
    ]);
    const source = all || list;
    const counts = { all: source.length };
    for (const s of db.FINAL_STATUSES) counts[s] = source.filter((b) => b.status === s).length;
    return res.status(200).json({ count: list.length, counts, data: list.map(withoutPhoto) });
  }
  if (view === 'active') {
    const list = await db.getActiveBookings({ date });
    return res.status(200).json({
      count: list.length,
      summary: { active: list.length, expected: list.reduce((sum, b) => sum + (b.price || 0), 0) },
      data: list.map(withoutPhoto),
    });
  }
  if (view) return badRequest(res, ['View must be active or history']);

  const list = await db.getBookings({ date });
  const data = list.map(({ photo, ...b }) => ({ ...b, hasPhoto: Boolean(photo) }));
  const active = data.filter((b) => b.status !== 'cancelled');
  res.status(200).json({
    count: data.length,
    summary: { active: active.length, expected: active.reduce((sum, b) => sum + b.price, 0) },
    data,
  });
}));

router.get('/bookings/:id', requirePin, wrap(async (req, res) => {
  const booking = await db.getBooking(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  res.status(200).json({ data: booking });
}));

router.post('/bookings/:id/status', requirePin, wrap(async (req, res) => {
  const value = req.body && req.body.status;
  if (!STATUSES.includes(value)) return badRequest(res, [`Status must be one of: ${STATUSES.join(', ')}`]);
  const booking = await db.setStatus(req.params.id, value);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  const { photo, ...rest } = booking;
  res.status(200).json({ data: { ...rest, hasPhoto: Boolean(photo) } });
}));

// ---------- Notifications ----------

// Barbers: staff open a barber's inbox on the staff page (behind the staff PIN).
router.get('/notifications/unread', requirePin, wrap(async (_req, res) => {
  res.status(200).json({ data: await db.unreadStylistCounts() });
}));

router.get('/notifications/stylists/:id', requirePin, wrap(async (req, res) => {
  const stylist = (await db.getStylists()).find((s) => s.id === req.params.id);
  if (!stylist) return res.status(404).json({ error: 'Barber not found' });
  const data = await db.getNotifications('stylist', stylist.id);
  res.status(200).json({ stylist: stylist.name, unread: data.filter((n) => !n.read).length, data });
}));

router.post('/notifications/stylists/:id/read', requirePin, wrap(async (req, res) => {
  const stylist = (await db.getStylists()).find((s) => s.id === req.params.id);
  if (!stylist) return res.status(404).json({ error: 'Barber not found' });
  res.status(200).json({ marked: await db.markNotificationsRead('stylist', stylist.id) });
}));

// Customers have no account. They see their notifications by entering the name and mobile number
// they booked with. Only notifications for bookings under that exact name + number are returned.
const sameName = (a, b) => text(a).replace(/\s+/g, ' ').toLowerCase() === text(b).replace(/\s+/g, ' ').toLowerCase();

async function customerNotifications(req, res) {
  const body = req.body || {};
  const name = text(body.name);
  const mobile = normalizeMobile(body.mobile);
  if (!name || !validMobile(mobile)) {
    badRequest(res, ['Enter the name and mobile number you booked with']);
    return null;
  }
  const bookings = (await db.getBookingsByMobile(mobile)).filter((b) => sameName(b.customer, name));
  if (!bookings.length) {
    res.status(404).json({ error: 'No bookings found for that name and mobile number' });
    return null;
  }
  const ids = new Set(bookings.map((b) => b.id));
  return (await db.getNotifications('customer', mobile)).filter((n) => ids.has(n.bookingId));
}

router.post('/my/notifications', wrap(async (req, res) => {
  const data = await customerNotifications(req, res);
  if (!data) return;
  res.status(200).json({ unread: data.filter((n) => !n.read).length, data });
}));

router.post('/my/notifications/read', wrap(async (req, res) => {
  const data = await customerNotifications(req, res);
  if (!data) return;
  res.status(200).json({ marked: await db.markNotificationIdsRead(data.filter((n) => !n.read).map((n) => n.id)) });
}));

module.exports = router;
