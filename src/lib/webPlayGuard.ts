/**
 * While a board is on screen, keep the browser itself out of the play.
 *
 *  • No edge-swipe "back". iOS starts its history swipe from a thin band at
 *    either side of the screen — exactly where the outer columns of tiles sit.
 *    The only lever Safari gives a page is cancelling that first touchstart.
 *    Cancelling it also cancels the click it would have produced, so a touch
 *    that lands on a control is left alone: a tap can't navigate anywhere.
 *    (Pointer events carry on regardless, so tiles still drag.)
 *  • On Android the same swipes are horizontal overscroll, and a stray drag at
 *    the top is pull-to-refresh. Both are turned off in the CSS below.
 *  • No text selection: a slow grab that lands on the HUD or the hint line
 *    must not long-press a word, and a drag across the screen must not paint
 *    a highlight. Text-entry controls keep theirs.
 *
 * The rules live in the page <head> (see installWebHead); the hook switches
 * them on for exactly as long as a board screen is mounted.
 */

import { useEffect } from "react";
import { Platform } from "react-native";

/** Goes on <html> while a board is being played. */
const PLAYING_CLASS = "gh-playing";

export const PLAY_GUARD_CSS = `
.gh-playing,.gh-playing body{overscroll-behavior:none}
.gh-playing{-webkit-user-select:none;user-select:none}
.gh-playing input,.gh-playing textarea,.gh-playing [contenteditable]:not([contenteditable="false"]){-webkit-user-select:text;user-select:text}
`;

/** Safari's edge recogniser starts about 20px in from the screen edge; this leaves a little margin. */
const EDGE = 24;

/** Anything that acts on a click: cancelling its touchstart would swallow the click. */
const CONTROL =
  'a,button,input,textarea,select,[role="button"],[role="link"],[contenteditable]:not([contenteditable="false"])';

function onTouchStart(e: TouchEvent) {
  if (!e.cancelable) return;
  // Measured from the on-screen edges, so it stays right under pinch-zoom.
  const view = window.visualViewport;
  const screenLeft = view ? view.offsetLeft : 0;
  const screenRight = screenLeft + (view ? view.width : window.innerWidth);
  for (const touch of e.changedTouches) {
    const inBand = touch.clientX < screenLeft + EDGE || touch.clientX > screenRight - EDGE;
    const onControl = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(CONTROL);
    if (inBand && !onControl) {
      e.preventDefault();
      return;
    }
  }
}

export function useWebPlayGuard() {
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const root = document.documentElement;
    root.classList.add(PLAYING_CLASS);
    // Only a finger can edge-swipe, and browsers flag scroll-blocking touch
    // listeners — so don't add one where it could never fire.
    const touchScreen = navigator.maxTouchPoints > 0;
    if (touchScreen) document.addEventListener("touchstart", onTouchStart, { passive: false });
    return () => {
      if (touchScreen) document.removeEventListener("touchstart", onTouchStart);
      root.classList.remove(PLAYING_CLASS);
    };
  }, []);
}
