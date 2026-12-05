// Copyright 2026 Alex Degner (alex@ergofox.me)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// the "Panel color" preset: the chrome surface the reading area blends into.
// Desktop uses the panel gray, mobile the tinted `--md-surface`
// (see App.mobile.scss); the swatch preview, the seamless flow and the
// paginator iframe all resolve the same token.
export const PANEL_BACKGROUND = "var(--md-reading-panel)";

// older builds stored the preset as a surface or panel token; keep those
// settings working and let the panel swatch light up again
const LEGACY_PANEL_BACKGROUNDS = [
  "var(--md-surface)",
  "var(--md-surface-container)",
  "var(--md-color-panel-top)",
  "var(--md-tinted-panel)",
];

export const normalizeBackground = (background: string): string =>
  LEGACY_PANEL_BACKGROUNDS.includes(background) ? PANEL_BACKGROUND : background;

// presets may reference theme tokens (var(--md-*)); CSS variables do not
// cross into the paginator's iframes, so resolve them to concrete colors
export const resolveBackground = (background: string): string => {
  const match = normalizeBackground(background).match(/^var\((--[\w-]+)\)$/);
  if (!match) return background;
  const color = getComputedStyle(document.documentElement)
    .getPropertyValue(match[1])
    .trim();
  // an unknown token yields an empty string; keep the paper white instead
  // of leaving the reading area transparent
  return color || "#ffffff";
};
