import React, { useRef, useEffect, useCallback } from 'react';

const SCROLL_MOVE_THRESHOLD_PX = 10;
const DEFAULT_LONG_PRESS_MS = 500;

export interface ScrollSafePressOptions {
  disabled?: boolean;
  onLongPress?: () => void;
  longPressDelayMs?: number;
  /** Keep execution inside onClick after passing the 10px scroll guard (recommended for <input type="file">.click() in WebViews) */
  deferToClick?: boolean;
  stopPropagation?: boolean;
}

interface ActivePointerSession {
  key: string;
  pointerId: number;
  startX: number;
  startY: number;
  isScrolling: boolean;
  longPressTriggered: boolean;
  longPressTimer: number | null;
  suppressClickKey: string | null;
  suppressClickUntil: number;
}

export interface ScrollSafePressHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
}

/**
 * 10px Scroll-Move Guard + Zero-Delay Tap Handler:
 * - Never triggers actions on onPointerDown / onTouchStart.
 * - Tracks (startX, startY) on press; if finger moves > 10px, sets isScrolling = true and cancels press/long-press.
 * - Executes action immediately on onPointerUp (zero 300ms delay) ONLY if !isScrolling and distance <= 10px.
 * - Suppresses trailing browser click events after pointer handling or scroll cancellation.
 */
export function useScrollSafePress() {
  const sessionRef = useRef<ActivePointerSession>({
    key: '',
    pointerId: -1,
    startX: 0,
    startY: 0,
    isScrolling: false,
    longPressTriggered: false,
    longPressTimer: null,
    suppressClickKey: null,
    suppressClickUntil: 0,
  });

  const windowCleanupRef = useRef<(() => void) | null>(null);

  const clearLongPressTimer = useCallback(() => {
    const s = sessionRef.current;
    if (s.longPressTimer !== null) {
      window.clearTimeout(s.longPressTimer);
      s.longPressTimer = null;
    }
  }, []);

  const detachWindowListeners = useCallback(() => {
    if (windowCleanupRef.current) {
      windowCleanupRef.current();
      windowCleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearLongPressTimer();
      detachWindowListeners();
    };
  }, [clearLongPressTimer, detachWindowListeners]);

  const getPressProps = useCallback(
    (
      key: string,
      action: () => void,
      options: ScrollSafePressOptions = {}
    ): ScrollSafePressHandlers => {
      const {
        disabled = false,
        onLongPress,
        longPressDelayMs = DEFAULT_LONG_PRESS_MS,
        deferToClick = false,
        stopPropagation = false,
      } = options;

      const cancelActiveSession = (markSuppressClick: boolean) => {
        const s = sessionRef.current;
        clearLongPressTimer();
        detachWindowListeners();
        if (markSuppressClick && s.key) {
          s.suppressClickKey = s.key;
          s.suppressClickUntil = performance.now() + 550;
        }
        s.pointerId = -1;
        s.key = '';
        s.isScrolling = false;
      };

      return {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
          if (stopPropagation) e.stopPropagation();
          if (disabled) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;

          clearLongPressTimer();
          detachWindowListeners();

          const s = sessionRef.current;
          s.key = key;
          s.pointerId = e.pointerId;
          s.startX = e.clientX;
          s.startY = e.clientY;
          s.isScrolling = false;
          s.longPressTriggered = false;
          // Clear any old suppression so rapid repeat taps on the same button always fire immediately
          s.suppressClickKey = null;
          s.suppressClickUntil = 0;

          if (onLongPress) {
            s.longPressTimer = window.setTimeout(() => {
              s.longPressTimer = null;
              if (s.key === key && s.pointerId === e.pointerId && !s.isScrolling) {
                s.longPressTriggered = true;
                s.suppressClickKey = key;
                s.suppressClickUntil = performance.now() + 700;
                onLongPress();
              }
            }, longPressDelayMs);
          }

          const handleWindowMove = (ev: PointerEvent) => {
            const active = sessionRef.current;
            if (active.pointerId !== ev.pointerId || active.key !== key || active.isScrolling) {
              return;
            }
            const dx = ev.clientX - active.startX;
            const dy = ev.clientY - active.startY;
            if (Math.hypot(dx, dy) > SCROLL_MOVE_THRESHOLD_PX) {
              active.isScrolling = true;
              clearLongPressTimer();
            }
          };

          const handleWindowCancel = (ev: PointerEvent) => {
            const active = sessionRef.current;
            if (active.pointerId !== ev.pointerId) return;
            cancelActiveSession(true);
          };

          window.addEventListener('pointermove', handleWindowMove, { passive: true });
          window.addEventListener('pointercancel', handleWindowCancel, { passive: true });
          windowCleanupRef.current = () => {
            window.removeEventListener('pointermove', handleWindowMove);
            window.removeEventListener('pointercancel', handleWindowCancel);
          };
        },

        onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
          const s = sessionRef.current;
          if (s.pointerId !== e.pointerId || s.key !== key || s.isScrolling) return;
          const dx = e.clientX - s.startX;
          const dy = e.clientY - s.startY;
          if (Math.hypot(dx, dy) > SCROLL_MOVE_THRESHOLD_PX) {
            s.isScrolling = true;
            clearLongPressTimer();
          }
        },

        onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
          if (stopPropagation) e.stopPropagation();
          if (e.pointerType === 'mouse' && e.button !== 0) return;

          const s = sessionRef.current;
          clearLongPressTimer();
          detachWindowListeners();

          if (s.pointerId !== e.pointerId || s.key !== key) {
            return;
          }

          const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
          const moved = s.isScrolling || dist > SCROLL_MOVE_THRESHOLD_PX;
          const wasLongPress = s.longPressTriggered;

          s.pointerId = -1;
          s.key = '';
          s.isScrolling = false;
          s.longPressTriggered = false;

          if (disabled || moved || wasLongPress) {
            s.suppressClickKey = key;
            s.suppressClickUntil = performance.now() + 550;
            return;
          }

          if (deferToClick) {
            // Allow the browser click event to run immediately after verifying !moved
            s.suppressClickKey = null;
            s.suppressClickUntil = 0;
            return;
          }

          // Suppress trailing click and execute immediately with zero 300ms delay
          s.suppressClickKey = key;
          s.suppressClickUntil = performance.now() + 550;
          action();
        },

        onPointerLeave: () => {
          clearLongPressTimer();
        },

        onPointerCancel: () => {
          cancelActiveSession(true);
        },

        onClick: (e: React.MouseEvent<HTMLElement>) => {
          if (stopPropagation) e.stopPropagation();
          const s = sessionRef.current;
          if (s.suppressClickKey === key && performance.now() < s.suppressClickUntil) {
            s.suppressClickKey = null;
            s.suppressClickUntil = 0;
            return;
          }
          if (s.isScrolling || disabled) {
            return;
          }
          action();
        },
      };
    },
    [clearLongPressTimer, detachWindowListeners]
  );

  return { getPressProps };
}
