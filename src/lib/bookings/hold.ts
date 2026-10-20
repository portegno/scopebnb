/**
 * How long an unpaid booking holds its nights while the user pays — like a
 * cinema seat hold. Single source of truth for the server (availability) and
 * the client (the checkout countdown), so they never drift.
 */
export const HOLD_MINUTES = 10;
export const HOLD_MS = HOLD_MINUTES * 60 * 1000;

/**
 * Request-mode hold: when online payment is off, a booking isn't a mid-checkout
 * seat hold, it's a request the admin confirms out of band. Hold its nights far
 * longer (24h) so a real reservation keeps the calendar blocked while the admin
 * reviews and confirms it, instead of reopening after the 10-minute payment
 * window. The admin confirms (or cancels) within this window; a confirmed
 * booking then holds its nights permanently. Used by availability only.
 */
export const REQUEST_HOLD_HOURS = 24;
export const REQUEST_HOLD_MS = REQUEST_HOLD_HOURS * 60 * 60 * 1000;
