'use strict';
// Dates people give for posts. A date-time with a timezone is used as it is; one without is read in the website's own
// timezone (Settings > General), which is what "publish it on 11 December at 10:00" means to the person asking.

const SHAPE = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i;
// Time of day for a back date or planned date given without one.
const DEFAULT_HOUR = 9;
const MIN_MS = Date.UTC(1990, 0, 1);
const MAX_AHEAD_MS = 2 * 366 * 86400000;
// Clocks differ a little between this server and the caller.
const NOW_TOLERANCE_MS = 60000;

/** Minutes a named timezone is ahead of UTC at an instant. */
function zoneOffset(timeZone, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(at)).map(p => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000) / 60000);
}

/** Epoch ms of a wall-clock time (given as if it were UTC) in the website's timezone. */
async function fromSiteTime(ctx, wallClock, name) {
  const index = await ctx.request('', {namespace: ''});
  if (index?.timezone_string) {
    try {
      // The second pass corrects times close to a daylight-saving change.
      const guess = wallClock - zoneOffset(index.timezone_string, wallClock) * 60000;
      return wallClock - zoneOffset(index.timezone_string, guess) * 60000;
    } catch {
      // A timezone name this runtime does not know: use the numeric offset.
    }
  }
  const hours = index?.gmt_offset === undefined || index.gmt_offset === '' ? NaN : Number(index.gmt_offset);
  if (!Number.isFinite(hours)) throw new Error('The timezone of site ' + ctx.site.site_id + ' could not be read. Give ' + name + ' with a timezone, for example 2026-11-02T09:00:00+05:30. Nothing was saved.');
  return wallClock - hours * 3600000;
}

/** Parse a date for one argument; returns epoch ms. dateOnly allows a date without a time (09:00 is used). */
async function parseDate(ctx, value, name, {dateOnly = false} = {}) {
  const match = SHAPE.exec(String(value).trim());
  const bad = () => new Error(name + ' must be an ISO 8601 date-time such as 2026-11-02T09:00:00 (the website\'s timezone) or 2026-11-02T09:00:00+05:30' + (dateOnly ? ', or a date such as 2026-11-02' : '') + '.');
  if (!match) throw bad();
  const [, y, m, d, hour, minute, second = '00', zone] = match;
  if (hour === undefined && !dateOnly) throw new Error(name + ' needs a time as well as a date, for example ' + y + '-' + m + '-' + d + 'T09:00:00.');
  const [h, min, s] = hour === undefined ? [DEFAULT_HOUR, 0, 0] : [Number(hour), Number(minute), Number(second)];
  const wallClock = Date.UTC(Number(y), Number(m) - 1, Number(d), h, min, s);
  // Date.UTC rolls 30 February over to March; that is a typo, not a date.
  if (new Date(wallClock).toISOString().slice(0, 10) !== y + '-' + m + '-' + d || h > 23 || min > 59 || s > 59) throw bad();
  if (!zone) return fromSiteTime(ctx, wallClock, name);
  if (/^z$/i.test(zone)) return wallClock;
  const [, sign, zh, zm] = /^([+-])(\d\d):?(\d\d)$/.exec(zone);
  return wallClock - (sign === '-' ? -1 : 1) * (Number(zh) * 60 + Number(zm)) * 60000;
}

/** WordPress takes date_gmt without a zone suffix. */
const toGmt = ms => new Date(ms).toISOString().slice(0, 19);

/** A back date (or now) for a published post: not in the future, so WordPress publishes instead of scheduling. */
async function pastDateGmt(ctx, value) {
  const when = await parseDate(ctx, value, 'publish_date', {dateOnly: true});
  if (when > Date.now() + NOW_TOLERANCE_MS) throw new Error('publish_date must be now or in the past (it is ' + toGmt(when) + ' GMT). To publish later, use schedule_post; a post that is already published must first go back to draft with unpublish_post.');
  if (when < MIN_MS) throw new Error('publish_date is too far in the past.');
  return toGmt(when);
}

/** The date a draft should carry, past or future. A date alone never publishes or schedules a draft. */
async function plannedDateGmt(ctx, value) {
  const when = await parseDate(ctx, value, 'publish_date', {dateOnly: true});
  if (when < MIN_MS) throw new Error('publish_date is too far in the past.');
  if (when > Date.now() + MAX_AHEAD_MS) throw new Error('publish_date must be within 2 years.');
  return toGmt(when);
}

module.exports = {parseDate, toGmt, pastDateGmt, plannedDateGmt, MAX_AHEAD_MS};
