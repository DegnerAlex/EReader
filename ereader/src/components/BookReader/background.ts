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

import { isMobile } from "../../storage";

// presets may reference theme tokens (var(--md-*)); CSS variables do not
// cross into the paginator's iframes, so resolve them to concrete colors
export const resolveBackground = (background: string): string => {
  const match = background.match(/^var\((--[\w-]+)\)$/);
  if (!match) return background;
  // mobile only: the panel preset follows the tinted token so the
  // reading area matches the Android system bars
  const name =
    isMobile() && match[1] === "--md-surface-container"
      ? "--md-tinted-panel"
      : match[1];
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
};
