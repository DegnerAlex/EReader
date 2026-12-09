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

// Pull-to-refresh gesture controller for the mobile file list: a swipe
// from the top down past the threshold fires one refresh. The controller
// owns the touch gesture, the indicator DOM and the pull geometry; the
// owner only runs the reload and calls done() when it is finished.
//
// The indicator is driven with direct style writes through
// requestAnimationFrame — no framework re-render per touchmove, which is
// what made the earlier state-driven version janky. Smooth transitions
// are applied only on release (snap shut / refresh), never while the
// finger drags: the indicator must follow the finger exactly.

export interface PullToRefreshDeps {
    /** the swipe passed the threshold: start the reload */
    refresh(): void;
}

// swipe distance (after damping) that triggers the reload
const PULL_THRESHOLD = 64;
// the indicator never grows beyond this
const PULL_MAX = 96;
// touch delta → indicator px: 1.1 keeps the list glued to the finger
// (the earlier 0.55 made the list lag halfway behind the hand)
const PULL_DAMPING = 1.1;
// snap-back animation length, matches the .releasing CSS transition
const RELEASE_MS = 125;

export class PullToRefresh {
    private readonly deps: PullToRefreshDeps;
    private el: HTMLElement | null = null;
    private node: HTMLElement | null = null;
    private spinner: HTMLElement | null = null;
    private pullStartY = 0;
    private pulling = false;
    private busy = false;
    private progress = 0;
    private raf = 0;
    private releaseTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(deps: PullToRefreshDeps) {
        this.deps = deps;
    }

    /** creates the indicator and wires the touch listeners on the container */
    attach(el: HTMLElement) {
        if (this.node) return;
        this.el = el;
        const node = document.createElement("div");
        node.className = "pull-refresh";
        const spinner = document.createElement("span");
        spinner.className = "pull-spinner";
        node.appendChild(spinner);
        el.prepend(node);
        this.node = node;
        this.spinner = spinner;

        el.addEventListener("touchstart", this.onTouchStart, {passive: true});
        el.addEventListener("touchmove", this.onTouchMove, {passive: false});
        el.addEventListener("touchend", this.onTouchEnd);
        el.addEventListener("touchcancel", this.onTouchEnd);
    }

    /** unwires the listeners and removes the indicator; safe to repeat */
    detach() {
        const el = this.el;
        if (!el) return;
        this.el = null;
        el.removeEventListener("touchstart", this.onTouchStart);
        el.removeEventListener("touchmove", this.onTouchMove);
        el.removeEventListener("touchend", this.onTouchEnd);
        el.removeEventListener("touchcancel", this.onTouchEnd);
        this.node?.remove();
        this.node = null;
        this.spinner = null;
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        clearTimeout(this.releaseTimer);
        this.pulling = false;
        this.busy = false;
        this.progress = 0;
    }

    /** the reload finished: close the refreshing spinner with a snap */
    done() {
        if (!this.busy) return;
        this.busy = false;
        this.closeNode();
    }

    private onTouchStart = (e: TouchEvent) => {
        if (this.busy) return;
        // a quick re-grab during the snap-back must not drag through the
        // release transition: clear it and follow the finger plainly
        clearTimeout(this.releaseTimer);
        this.node?.classList.remove("releasing");
        this.pullStartY = e.touches[0].clientY;
        this.pulling = false;
    };

    private onTouchMove = (e: TouchEvent) => {
        const el = this.el;
        if (!el || this.busy) return;
        const y = e.touches[0].clientY;
        // while the list scrolls, re-anchor: the pull starts at scrollTop 0
        if (!this.pulling && el.scrollTop > 0) {
            this.pullStartY = y;
            return;
        }
        const dy = y - this.pullStartY;
        if (dy <= 0) {
            if (this.pulling && this.progress !== 0) {
                this.setProgress(0);
            }
            return;
        }
        // the swipe owns the gesture now: stop the page scroll behind it
        this.pulling = true;
        e.preventDefault();
        this.setProgress(Math.min(dy * PULL_DAMPING, PULL_MAX));
    };

    private onTouchEnd = () => {
        if (!this.pulling) return;
        this.pulling = false;
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        if (this.progress >= PULL_THRESHOLD) {
            this.progress = 0;
            this.busy = true;
            this.node?.classList.add("refreshing");
            this.deps.refresh();
        } else {
            this.closeNode();
        }
    };

    /** snaps the indicator shut: a transition, then plain height 0 */
    private closeNode() {
        const node = this.node;
        if (!node) return;
        node.classList.remove("refreshing");
        node.classList.add("releasing");
        node.style.height = "0px";
        this.spinner?.style.setProperty("opacity", "0");
        clearTimeout(this.releaseTimer);
        this.releaseTimer = setTimeout(() => {
            node.classList.remove("releasing");
        }, RELEASE_MS);
    }

    private setProgress(distance: number) {
        this.progress = distance;
        // coalesce the touchmove storm into one style write per frame
        if (!this.raf) {
            this.raf = requestAnimationFrame(() => {
                this.raf = 0;
                this.applyProgress();
            });
        }
    }

    private applyProgress() {
        if (!this.node || !this.spinner) return;
        this.node.style.height = `${this.progress}px`;
        // the spinner brightens as the pull approaches the threshold
        const ready = Math.min(1, this.progress / PULL_THRESHOLD);
        this.spinner.style.opacity = String(0.45 + 0.55 * ready);
    }
}
