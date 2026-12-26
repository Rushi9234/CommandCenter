/**
 * Centralized application timezone policy (BUG-04).
 * Defaults to 'Asia/Kolkata' (IST) and can be overridden via APP_TIMEZONE.
 */
export const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';

const SAFE_APP_TIMEZONE = /^[A-Za-z_\/+-]+$/.test(APP_TIMEZONE) ? APP_TIMEZONE : 'Asia/Kolkata';

/**
 * SQL expression returning today's calendar date in APP_TIMEZONE (Asia/Kolkata),
 * independent of the PostgreSQL connection session timezone (which is UTC).
 */
export const APP_CALENDAR_DATE_SQL = `(CURRENT_TIMESTAMP AT TIME ZONE '${SAFE_APP_TIMEZONE}')::date`;

/** Convert a UTC TIMESTAMP WITHOUT TIME ZONE column to an IST calendar DATE. */
export const istDateFromTimestamp = (col: string): string =>
  `(${col} AT TIME ZONE 'UTC' AT TIME ZONE '${SAFE_APP_TIMEZONE}')::date`;

/** Convert a TIMESTAMPTZ column to an IST calendar DATE. */
export const istDateFromTimestamptz = (col: string): string =>
  `(${col} AT TIME ZONE '${SAFE_APP_TIMEZONE}')::date`;

/** Midnight of an IST calendar date expression, as a UTC TIMESTAMP WITHOUT TIME ZONE. */
export const utcTimestampAtIstDateStart = (dateExpr: string): string =>
  `((${dateExpr})::timestamp AT TIME ZONE '${SAFE_APP_TIMEZONE}' AT TIME ZONE 'UTC')`;

/** Midnight of an IST calendar date expression, as a TIMESTAMPTZ. */
export const timestamptzAtIstDateStart = (dateExpr: string): string =>
  `((${dateExpr})::timestamp AT TIME ZONE '${SAFE_APP_TIMEZONE}')`;

/**
 * Formats a Date into 'YYYY-MM-DD' in the configured application timezone (default IST).
 * Ensures 1:00 AM IST on Nov 24 formats as '2026-11-24' rather than UTC '2026-11-23'.
 */
export const getLocalCalendarDate = (date: Date = new Date(), timeZone: string = APP_TIMEZONE): string => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};

/**
 * Formats a Date into 'HH:MM:SS' (24-hour) in the configured application timezone (default IST).
 */
export const getLocalTimeString = (date: Date = new Date(), timeZone: string = APP_TIMEZONE): string => {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
};

/**
 * Extracts 'YYYY-MM-DD' from a PostgreSQL DATE column value (which node-postgres
 * parses as midnight in the Node process's local timezone) or string without UTC shift.
 */
export const formatSqlDate = (value: string | Date | null | undefined): string => {
  if (!value) return '';
  if (typeof value === 'string') return value.split('T')[0];
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
};
