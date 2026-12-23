// delivery.js — arrival dates worked out from "arrives N to M days after ordering".
//
// A product stores a number of DAYS (for example 15 to 30), never fixed dates, so the same product shows every customer THEIR OWN
// arrival dates: someone ordering today sees today + 15 … today + 30, someone ordering next week sees a week later.
// Dates are plain 'YYYY-MM-DD' strings in Uganda's time zone, so the shop and the customer always agree on what "today" is.
const TZ = 'Africa/Kampala';
const MAX_DAYS = 365;

function todayKampala(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function addDays(ymd, n) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const isDay = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

// Validates what the admin typed. Returns { min, max } (whole days, min <= max) or null when no delivery time was set.
function cleanLeadDays(minV, maxV) {
  const has = [minV, maxV].filter(isDay);
  if (!has.length) return null;
  const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  const lo = isDay(minV) ? Math.floor(Number(minV)) : Math.floor(Number(maxV));
  const hi = isDay(maxV) ? Math.floor(Number(maxV)) : lo;
  if (lo < 0 || hi < 0) bad('Delivery days cannot be negative.');
  if (hi > MAX_DAYS) bad(`Delivery time cannot be more than ${MAX_DAYS} days.`);
  if (hi < lo) bad('The longest delivery time must be the same as or more than the shortest.');
  return { min: lo, max: hi };
}

// The dates a customer ordering on `today` is promised.
function windowFrom(minDays, maxDays, today = todayKampala()) {
  if (!isDay(minDays) && !isDay(maxDays)) return null;
  const lo = isDay(minDays) ? Number(minDays) : Number(maxDays), hi = Math.max(lo, isDay(maxDays) ? Number(maxDays) : lo);
  return { from: addDays(today, lo), to: addDays(today, hi), minDays: lo, maxDays: hi };
}

// A whole order arrives together: it is ready when its slowest item is. Items with no delivery time set do not delay it.
function orderWindow(items, today = todayKampala()) {
  const timed = (items || []).filter((i) => isDay(i.leadMinDays) || isDay(i.leadMaxDays));
  if (!timed.length) return null;
  const lo = Math.max(...timed.map((i) => (isDay(i.leadMinDays) ? Number(i.leadMinDays) : Number(i.leadMaxDays))));
  const hi = Math.max(...timed.map((i) => (isDay(i.leadMaxDays) ? Number(i.leadMaxDays) : Number(i.leadMinDays))));
  return windowFrom(lo, Math.max(lo, hi), today);
}

module.exports = { TZ, MAX_DAYS, todayKampala, addDays, cleanLeadDays, windowFrom, orderWindow };
