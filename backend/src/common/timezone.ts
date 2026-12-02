/**
 * Centralized application timezone policy (BUG-04).
 * Defaults to 'Asia/Kolkata' (IST) and can be overridden via APP_TIMEZONE.
 */
export const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';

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
