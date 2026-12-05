// Salon hours and slot rules. All times are Philippine time (UTC+8, no daylight saving).
const OPEN = 9;
const CLOSE = 18;
const MAX_DAYS_AHEAD = 60;
// Starting barbers for a new database. After that, staff add and remove barbers on the staff page.
const DEFAULT_STYLISTS = ['Jen Mercado', 'Marco Dizon', 'Bea Santiago'];

const pad = (n) => String(n).padStart(2, '0');
const hourOf = (time) => Number(time.slice(0, 2));

function nowPH() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

function addDays(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const isSunday = (date) => new Date(date + 'T00:00:00Z').getUTCDay() === 0;

function label(time) {
  const h = hourOf(time);
  return `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
}

function checkDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date))) {
    return 'Date must be in YYYY-MM-DD format';
  }
  const today = nowPH().date;
  if (date < today) return "Date can't be in the past";
  if (date > addDays(today, MAX_DAYS_AHEAD)) return `Bookings are only open up to ${MAX_DAYS_AHEAD} days ahead`;
  if (isSunday(date)) return 'The salon is closed on Sundays';
  return null;
}

// True if [start, start + duration) doesn't overlap any active booking.
function isFree(bookings, time, duration) {
  const start = hourOf(time);
  const end = start + duration;
  return bookings.every((b) => {
    if (b.status === 'cancelled') return true;
    const bStart = hourOf(b.time);
    return bStart + b.duration <= start || bStart >= end;
  });
}

function slotsFor(date, duration, bookings) {
  const now = nowPH();
  const slots = [];
  for (let h = OPEN; h < CLOSE; h++) {
    const time = `${pad(h)}:00`;
    const fitsHours = h + duration <= CLOSE;
    const notPast = date !== now.date || h > now.hour;
    slots.push({ time, label: label(time), available: fitsHours && notPast && isFree(bookings, time, duration) });
  }
  return slots;
}

module.exports = { OPEN, CLOSE, DEFAULT_STYLISTS, nowPH, addDays, isSunday, label, checkDate, isFree, slotsFor, hourOf };
