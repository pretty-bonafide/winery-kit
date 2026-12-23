/** Whether this runtime can format times in `timeZone`. One it cannot would
 * throw while a page or the cart renders. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
