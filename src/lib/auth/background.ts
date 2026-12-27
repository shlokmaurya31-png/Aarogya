/**
 * Sent by a request nobody made: a screen refreshing itself on a timer. It is answered like any other, but does not
 * count as activity (session.ts), so a screen left open still signs out after 30 minutes. It can only shorten a session.
 */
export const BACKGROUND_HEADER = "x-aarogya-background";
