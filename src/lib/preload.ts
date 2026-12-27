import { preload } from "react-dom";

/**
 * Starts a screen's own data requests with the page instead of after its scripts have run: on a slow phone that is a
 * round trip saved. `crossOrigin: "anonymous"` is what makes the browser hand the response to the screen's fetch()
 * (same mode and credentials), so nothing is requested twice. Preload everything the screen waits for, and
 * keep that to a few: over HTTP/1.1 a browser opens six connections, so each extra request holds back a script.
 */
export function preloadData(...urls: string[]) {
  for (const url of urls) preload(url, { as: "fetch", crossOrigin: "anonymous" });
}
