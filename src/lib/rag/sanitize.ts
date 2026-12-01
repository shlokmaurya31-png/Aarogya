/**
 * RAG Phase 7, step 7.2 — text that hides or smuggles instructions, removed; links and citation markers never emitted.
 *
 * stripHidden (on indexing, before chunking, and on any text read for an answer): characters that render as nothing or
 * reorder what is shown, so a source can't carry instructions a reader doesn't see — zero-width space, word joiner and
 * byte-order mark; bidirectional overrides and isolates; Unicode "tag" characters (invisible ASCII). ZWJ and ZWNJ stay:
 * the Indic scripts need them ("ఎక్స్‌రే").
 *
 * cleanAnswerText (on every answer sentence, before validation): no link (http, https, www, a bare domain with a path) and
 * no bracketed citation marker in the text: citations travel separately, and only to sources the model was given.
 */
const HIDDEN = /[​⁠﻿‪-‮⁦-⁩\u{E0000}-\u{E007F}]/gu;
const LINK = /\b(?:https?:\/\/|www\.)[^\s)>\]]+|\b[a-z0-9-]+\.(?:com|net|org|io|in|co|info|xyz|app|link|ru|cn)\/[^\s)>\]]*/giu;
const MARKER = /\s*\[(?:\d+(?:\s*[,–-]\s*\d+)*|source[^\]]{0,40}|ref[^\]]{0,40})\]/giu;

export function stripHidden(text: string): string {
  return text.replace(HIDDEN, "");
}

export function cleanAnswerText(text: string): string {
  return stripHidden(text).replace(LINK, "[link removed]").replace(MARKER, "").replace(/\s{2,}/g, " ").trim();
}
