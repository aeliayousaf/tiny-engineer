/**
 * Backward-compatible re-exports. Session logic lives in conversation-session.mjs.
 */
export {
  replyLooksLikeQuestion,
  setAwaitReplyListen,
  clearAwaitReplyListen,
  consumeAwaitReplyListen,
  syncAwaitReplyFromSpoken,
  openOrRefreshSession,
  endSession,
  markSessionStopped,
  sessionShouldListen,
  looksLikeHardStop,
  hardStopAck,
} from "./conversation-session.mjs";
