// UTC is not in Intl's list on every runtime; it is the column default, so always accept it.
export const TIMEZONES = [
  ...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')]),
];

/** YYYY-MM-DD of `ms` in `timezone` (en-CA formats dates as ISO). */
export const localDate = (timezone: string, ms = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(ms);
