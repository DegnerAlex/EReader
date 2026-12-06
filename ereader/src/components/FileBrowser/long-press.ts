/*
 * Copyright 2026 Alex Degner (alex@ergofox.me)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// The long-press gesture behind the library list tooltip: a touch/pen press
// held for LONG_PRESS_MS (without moving more than LONG_PRESS_SLOP) shows
// the full file name in a bubble, and the click that follows the release
// must not open the row. Owns the timers and the suppress-open flag; the
// parent supplies the state patches and the actual open.

export interface TipRect {
  name: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface LongPressTipDeps {
  /** show the bubble for this row rect (parent: setState) */
  showTip: (tip: TipRect) => void;
  /** hide the bubble (parent: cancel + setState) */
  hideTip: () => void;
  /** the row genuinely opens (no release-after-long-press) */
  open: (name: string) => void;
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;
const TOOLTIP_MS = 2600;

export class LongPressTip {
  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private tipTimer: ReturnType<typeof setTimeout> | null = null;
  private pressOrigin = { x: 0, y: 0 };
  // a long press is followed by a click on release; open nothing in that case
  private suppressOpen = false;

  constructor(private readonly deps: LongPressTipDeps) {}

  /** pointerdown on a row; touch and pen only — with a mouse the native
   *  `title` tooltip covers it, and a held mouse button would otherwise pop
   *  the bubble by accident */
  begin = (e: PointerEvent, name: string) => {
    if (e.pointerType === "mouse") return;
    this.cancelPress();
    this.suppressOpen = false;
    this.pressOrigin = { x: e.clientX, y: e.clientY };
    const row = e.currentTarget as HTMLElement;
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      this.suppressOpen = true;
      const rect = row.getBoundingClientRect();
      this.cancelTip();
      this.deps.showTip({
        name,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      });
      this.tipTimer = setTimeout(this.deps.hideTip, TOOLTIP_MS);
    }, LONG_PRESS_MS);
  };

  /** pointermove: moving the finger cancels the press — this is a scroll,
   *  not a long press */
  track = (e: PointerEvent) => {
    if (this.pressTimer === null) return;
    if (
      Math.abs(e.clientX - this.pressOrigin.x) > LONG_PRESS_SLOP ||
      Math.abs(e.clientY - this.pressOrigin.y) > LONG_PRESS_SLOP
    ) {
      this.cancelPress();
    }
  };

  /** pointerup / cancel / leave */
  end = () => {
    this.cancelPress();
  };

  /** click on a row: after a long press this only consumes the suppression
   *  and keeps the tooltip; otherwise the tooltip hides and the row opens */
  openRow = (name: string) => {
    if (this.suppressOpen) {
      this.suppressOpen = false;
      return;
    }
    this.deps.hideTip();
    this.deps.open(name);
  };

  /** drop a pending auto-hide timer (the parent hides the bubble itself) */
  cancelTip = () => {
    if (this.tipTimer !== null) {
      clearTimeout(this.tipTimer);
      this.tipTimer = null;
    }
  };

  /** unmount: nothing must fire afterwards */
  dispose = () => {
    this.cancelPress();
    this.cancelTip();
  };

  private cancelPress() {
    if (this.pressTimer !== null) {
      clearTimeout(this.pressTimer);
      this.pressTimer = null;
    }
  }
}
