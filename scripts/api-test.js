// Usage:
//   npm run test:api
//   npm run test:api -- https://your-app.onrender.com 1234      (URL, then staff PIN)
const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const PIN = process.argv[3] || process.env.ADMIN_PIN || '1234';
let passed = 0;
let failed = 0;

async function check(label, method, path, body, expected, test, headers = {}) {
  const options = { method, headers: { ...headers } };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, options);
  const json = await res.json().catch(() => null);
  const ok = res.status === expected && (!test || test(json));
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${res.status}  ${method} ${path.slice(0, 60)}  - ${label}`);
  if (!ok) console.log('      expected', expected, 'got', JSON.stringify(json));
  return json;
}

const staff = { 'x-admin-pin': PIN };

function nextWorkday(daysAhead) {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function nextSunday() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 0);
  return d.toISOString().slice(0, 10);
}

(async () => {
  console.log('Testing', BASE, '\n');
  await check('health', 'GET', '/api/health', undefined, 200);

  const styles = await check('list hairstyles', 'GET', '/api/hairstyles', undefined, 200,
    (j) => j.data.length > 0 && j.data.every((s) => s.photo || s.custom));
  const style = styles.data.find((s) => s.duration === 1 && !s.custom);
  const stylist = styles.stylists[0];
  const date = nextWorkday(7);
  // A mobile number unique to this run, so notification counts only include this run's bookings.
  const mobile = '0917' + String(Date.now()).slice(-7);
  const rid = () => 'test-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

  const slots = await check('open slots', 'GET',
    `/api/slots?date=${date}&stylist=${encodeURIComponent(stylist)}&hairstyleId=${style.id}`, undefined, 200,
    (j) => j.slots.length === 9);
  const open = slots.slots.find((s) => s.available);

  const booking = {
    hairstyleId: style.id, stylist, date, time: open.time,
    customer: 'Test Customer', mobile, notes: 'API test',
  };
  const requestId = rid();
  const created = await check('create booking', 'POST', '/api/bookings', { ...booking, requestId }, 201,
    (j) => j.data.id.startsWith('MH-') && j.data.price === style.price && !('mobile' in j.data) && j.replayed === false);

  // ---------- Notifications ----------
  const me = { name: 'test customer', mobile };
  const barbers = await check('list barbers', 'GET', '/api/stylists', undefined, 200, (j) => j.data.length >= 1);
  const assigned = barbers.data.find((b) => b.name === stylist);
  const other = barbers.data.find((b) => b.name !== stylist);
  const forBooking = (list, type) => list.filter((n) => n.bookingId === created.data.id && n.type === type);

  await check('customer gets one confirmation', 'POST', '/api/my/notifications', me, 200,
    (j) => forBooking(j.data, 'booking-confirmed').length === 1
      && j.data[0].message.startsWith('Your appointment has been successfully booked!')
      && j.data[0].details.ref === created.data.id && j.data[0].read === false && j.data[0].createdAt);
  await check('assigned barber gets one notification', 'GET', `/api/notifications/stylists/${assigned.id}`, undefined, 200,
    (j) => forBooking(j.data, 'new-appointment').length === 1
      && forBooking(j.data, 'new-appointment')[0].message.includes('Test Customer has booked'), staff);
  if (other) {
    await check('other barber gets nothing', 'GET', `/api/notifications/stylists/${other.id}`, undefined, 200,
      (j) => forBooking(j.data, 'new-appointment').length === 0, staff);
  } else {
    console.log('SKIP  only one barber, so the other-barber check was skipped');
  }
  await check('barber inbox needs PIN', 'GET', `/api/notifications/stylists/${assigned.id}`, undefined, 401);

  await check('retried request returns same booking', 'POST', '/api/bookings', { ...booking, requestId }, 200,
    (j) => j.replayed === true && j.data.id === created.data.id);
  await check('retry made no duplicate (customer)', 'POST', '/api/my/notifications', me, 200,
    (j) => j.data.length === 1);
  await check('retry made no duplicate (barber)', 'GET', `/api/notifications/stylists/${assigned.id}`, undefined, 200,
    (j) => forBooking(j.data, 'new-appointment').length === 1, staff);

  await check('failed booking (slot taken)', 'POST', '/api/bookings', { ...booking, requestId: rid() }, 409);
  await check('failed booking made no notification', 'POST', '/api/my/notifications', me, 200,
    (j) => j.data.length === 1);
  await check('wrong mobile cannot read notifications', 'POST', '/api/my/notifications',
    { name: 'Test Customer', mobile: '09990000000' }, 404);
  await check('wrong name cannot read notifications', 'POST', '/api/my/notifications',
    { name: 'Someone Else', mobile }, 404);
  await check('name + phone are required', 'POST', '/api/my/notifications', { name: '' }, 400);
  await check('bad request id', 'POST', '/api/bookings', { ...booking, requestId: 'bad id!' }, 400);

  await check('customer marks read', 'POST', '/api/my/notifications/read', me, 200, (j) => j.marked === 1);
  await check('still there after reading (persisted)', 'POST', '/api/my/notifications', me, 200,
    (j) => j.data.length === 1 && j.data[0].read === true && j.unread === 0);
  await check('unread counts for barbers', 'GET', '/api/notifications/unread', undefined, 200,
    (j) => (j.data[assigned.id] || 0) >= 1, staff);
  await check('barber marks read', 'POST', `/api/notifications/stylists/${assigned.id}/read`, {}, 200,
    (j) => j.marked >= 1, staff);
  await check('barber inbox kept after reading', 'GET', `/api/notifications/stylists/${assigned.id}`, undefined, 200,
    (j) => forBooking(j.data, 'new-appointment')[0].read === true, staff);

  await check('same slot again', 'POST', '/api/bookings', booking, 409);
  await check('missing fields', 'POST', '/api/bookings', {}, 400, (j) => j.errors.length >= 5);
  await check('bad mobile number', 'POST', '/api/bookings', { ...booking, mobile: '12345' }, 400,
    (j) => j.error.startsWith('Mobile number'));
  await check('sunday', 'POST', '/api/bookings', { ...booking, date: nextSunday() }, 400,
    (j) => j.error === 'The salon is closed on Sundays');
  await check('past date', 'POST', '/api/bookings', { ...booking, date: '2020-01-06' }, 400);
  await check('unknown hairstyle', 'POST', '/api/bookings', { ...booking, hairstyleId: 'nope', time: '17:00' }, 404);

  await check('bookings without PIN', 'GET', `/api/bookings?date=${date}`, undefined, 401);
  await check('bookings with PIN', 'GET', `/api/bookings?date=${date}`, undefined, 200,
    (j) => j.data.some((b) => b.id === created.data.id), staff);
  await check('one booking', 'GET', `/api/bookings/${created.data.id}`, undefined, 200,
    (j) => j.data.mobile === mobile, staff);
  await check('unknown booking', 'GET', '/api/bookings/MH-XXXXX', undefined, 404, null, staff);
  await check('bad status', 'POST', `/api/bookings/${created.data.id}/status`, { status: 'maybe' }, 400, null, staff);

  // ---------- Active appointments and history ----------
  const inActive = (id) => (j) => j.data.some((b) => b.id === id);
  const notIn = (id) => (j) => !j.data.some((b) => b.id === id);
  await check('new booking is active', 'GET', `/api/bookings?view=active&date=${date}`, undefined, 200, inActive(created.data.id), staff);
  await check('new booking not in history', 'GET', '/api/bookings?view=history', undefined, 200, notIn(created.data.id), staff);

  // Two more bookings at other times, to test each final status.
  const free = slots.slots.filter((s) => s.available && s.time !== open.time);
  const b2 = await check('second booking', 'POST', '/api/bookings', { ...booking, time: free[0].time, requestId: rid() }, 201);
  const b3 = await check('third booking', 'POST', '/api/bookings', { ...booking, time: free[1].time, requestId: rid() }, 201);

  for (const [b, status] of [[created, 'done'], [b2, 'cancelled'], [b3, 'no-show']]) {
    const id = b.data.id;
    await check(`mark ${status}`, 'POST', `/api/bookings/${id}/status`, { status }, 200,
      (j) => j.data.status === status && j.data.statusChangedAt && j.data.statusHistory.length === 2, staff);
    await check(`${status}: gone from active`, 'GET', `/api/bookings?view=active&date=${date}`, undefined, 200, notIn(id), staff);
    await check(`${status}: in history (all)`, 'GET', '/api/bookings?view=history', undefined, 200, inActive(id), staff);
    await check(`${status}: in its own filter`, 'GET', `/api/bookings?view=history&status=${status}`, undefined, 200,
      (j) => j.data.some((x) => x.id === id) && j.data.every((x) => x.status === status), staff);
    await check(`${status}: record kept intact`, 'GET', `/api/bookings/${id}`, undefined, 200,
      (j) => j.data.customer === 'Test Customer' && j.data.mobile === mobile && j.data.hairstyle === style.name
        && j.data.price === style.price && j.data.date === date && j.data.createdAt, staff);
  }
  for (const other of ['done', 'cancelled', 'no-show']) {
    await check(`filter ${other} shows only ${other}`, 'GET', `/api/bookings?view=history&status=${other}`, undefined, 200,
      (j) => j.data.every((x) => x.status === other) && j.counts[other] === j.data.length, staff);
  }
  const sorted = (dir) => (j) => j.data.every((x, i, arr) => i === 0
    || dir * (`${arr[i - 1].date} ${arr[i - 1].time}`.localeCompare(`${x.date} ${x.time}`)) <= 0);
  await check('history newest first by default', 'GET', '/api/bookings?view=history', undefined, 200, sorted(-1), staff);
  await check('history oldest first', 'GET', '/api/bookings?view=history&sort=asc', undefined, 200, sorted(1), staff);
  await check('bad history filter', 'GET', '/api/bookings?view=history&status=booked', undefined, 400, null, staff);
  await check('history needs PIN', 'GET', '/api/bookings?view=history', undefined, 401);

  await check('cancelled slot is free again', 'GET',
    `/api/slots?date=${date}&stylist=${encodeURIComponent(stylist)}&hairstyleId=${style.id}`, undefined, 200,
    (j) => j.slots.find((s) => s.time === free[0].time).available === true);
  await check('undo: back to booked', 'POST', `/api/bookings/${b3.data.id}/status`, { status: 'booked' }, 200,
    (j) => j.data.status === 'booked', staff);
  await check('undo: active again', 'GET', `/api/bookings?view=active&date=${date}`, undefined, 200, inActive(b3.data.id), staff);
  await check('original day list still works', 'GET', `/api/bookings?date=${date}`, undefined, 200,
    (j) => [created, b2, b3].every((b) => j.data.some((x) => x.id === b.data.id)), staff);
  await check('cancel booking', 'POST', `/api/bookings/${b3.data.id}/status`, { status: 'cancelled' }, 200,
    (j) => j.data.status === 'cancelled', staff);

  const testName = 'Test Style ' + Date.now();
  const added = await check('add hairstyle', 'POST', '/api/hairstyles', {
    name: testName, category: 'Others', price: 180, duration: 1,
    photo: style.photo,
  }, 201, (j) => j.data.id, staff);

  // ---------- Edit and delete hairstyles ----------
  const editBody = { name: testName + ' v2', category: 'K-Pop', price: 220, duration: 2, photo: style.photo, description: 'edited' };
  await check('edit hairstyle needs PIN', 'PUT', `/api/hairstyles/${added.data.id}`, editBody, 401);
  await check('edit hairstyle', 'PUT', `/api/hairstyles/${added.data.id}`, editBody, 200,
    (j) => j.data.name === editBody.name && j.data.price === 220 && j.data.duration === 2 && j.data.category === 'K-Pop', staff);
  await check('edit shows in list', 'GET', `/api/hairstyles/${added.data.id}`, undefined, 200,
    (j) => j.data.name === editBody.name && j.data.description === 'edited');
  await check('edit with bad data', 'PUT', `/api/hairstyles/${added.data.id}`, { ...editBody, price: -5, duration: 9 }, 400,
    (j) => j.errors.length === 2, staff);
  await check('edit to a name already used', 'PUT', `/api/hairstyles/${added.data.id}`, { ...editBody, name: style.name }, 409, null, staff);
  await check('edit unknown hairstyle', 'PUT', '/api/hairstyles/nope', editBody, 404, null, staff);
  const others = styles.data.find((s) => s.custom);
  if (others) {
    await check('edit "Others" without price or photo', 'PUT', `/api/hairstyles/${others.id}`,
      { name: others.name, category: others.category, duration: others.duration, description: others.description }, 200,
      (j) => j.data.price === 0 && j.data.custom === true, staff);
  }
  await check('delete hairstyle needs PIN', 'DELETE', `/api/hairstyles/${added.data.id}`, undefined, 401);
  await check('delete hairstyle', 'DELETE', `/api/hairstyles/${added.data.id}`, undefined, 200, null, staff);
  await check('deleted hairstyle hidden from list', 'GET', '/api/hairstyles', undefined, 200,
    (j) => !j.data.some((s) => s.id === added.data.id));
  await check('deleted hairstyle not found', 'GET', `/api/hairstyles/${added.data.id}`, undefined, 404);
  await check('cannot book deleted hairstyle', 'POST', '/api/bookings',
    { ...booking, hairstyleId: added.data.id, time: free[2].time, requestId: rid() }, 404);
  await check('delete again', 'DELETE', `/api/hairstyles/${added.data.id}`, undefined, 404, null, staff);
  await check('booked hairstyle can be edited, booking keeps old name', 'GET', `/api/bookings/${created.data.id}`, undefined, 200,
    (j) => j.data.hairstyle === style.name, staff);
  // ---------- Uploaded hairstyle photos ----------
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const upName = 'Upload Style ' + Date.now();
  const up = await check('add hairstyle with uploaded photo', 'POST', '/api/hairstyles',
    { name: upName, category: 'Others', price: 300, duration: 1, photoUpload: png }, 201,
    (j) => /^\/api\/images\/[a-f0-9]{24}$/.test(j.data.photo), staff);
  const firstPhoto = up.data.photo;
  const img = await fetch(BASE + firstPhoto);
  const imgOk = img.status === 200 && img.headers.get('content-type') === 'image/png' && (await img.arrayBuffer()).byteLength > 0;
  imgOk ? passed++ : failed++;
  console.log(`${imgOk ? 'PASS' : 'FAIL'}  ${img.status}  GET ${firstPhoto}  - uploaded photo is served as an image`);
  await check('no photo and no upload', 'POST', '/api/hairstyles',
    { name: upName + ' x', category: 'Others', price: 300, duration: 1 }, 400,
    (j) => j.error.startsWith('Add a photo'), staff);
  await check('upload that is not an image', 'POST', '/api/hairstyles',
    { name: upName + ' y', category: 'Others', price: 300, duration: 1, photoUpload: 'data:text/html;base64,PGI+' }, 400,
    (j) => j.error.includes('JPG, PNG or WEBP'), staff);
  const replaced = await check('replace photo by uploading a new one', 'PUT', `/api/hairstyles/${up.data.id}`,
    { name: upName, category: 'Others', price: 300, duration: 1, photoUpload: png }, 200,
    (j) => j.data.photo !== firstPhoto && j.data.photo.startsWith('/api/images/'), staff);
  await check('old uploaded photo removed', 'GET', firstPhoto, undefined, 404);
  await check('keep uploaded photo on edit', 'PUT', `/api/hairstyles/${up.data.id}`,
    { name: upName, category: 'Others', price: 350, duration: 1, photo: replaced.data.photo }, 200,
    (j) => j.data.photo === replaced.data.photo && j.data.price === 350, staff);
  await check('unknown image', 'GET', '/api/images/000000000000000000000000', undefined, 404);
  await check('delete uploaded test style', 'DELETE', `/api/hairstyles/${up.data.id}`, undefined, 200, null, staff);

  await check('invalid hairstyle', 'POST', '/api/hairstyles', { name: '', price: -1 }, 400,
    (j) => j.errors.length === 5, staff);
  await check('invalid JSON', 'POST', '/api/bookings', '{"customer":', 400);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('Could not run tests:', err.message);
  process.exit(1);
});
