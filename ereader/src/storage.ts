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

// Mobile (Android SAF / iOS) folder access via tauri-plugin-scoped-storage.
// The plugin's desktop implementation is a stub, so the desktop flow keeps
// using tauri-plugin-dialog + tauri-plugin-fs with plain paths.

import { invoke } from "@tauri-apps/api/core";

export const isMobile = () =>
  typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent);

export interface FolderHandle {
  id: string;
  name: string | null;
  uri: string | null;
}

export interface ScopedDirEntry {
  name: string;
  path: string;
  isFile: boolean;
  isDir: boolean;
  size: number | null;
  mimeType: string | null;
  lastModified: number | null;
}

export interface ScopedFileStat {
  name: string;
  path: string;
  isFile: boolean;
  isDir: boolean;
  size: number | null;
  mimeType: string | null;
  lastModified: number | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  invoke<T>(`plugin:scoped-storage|${command}`, args);

/**
 * Opens the system folder picker. Resolves to null when the user
 * cancels (the plugin reports "cancelled").
 */
export async function pickFolder(): Promise<FolderHandle | null> {
  try {
    return await call<FolderHandle>("pick_folder");
  } catch (e) {
    if (/cancel/i.test(String(e))) return null;
    throw e;
  }
}

export const forgetFolder = (folderId: string): Promise<void> =>
  call<void>("forget_folder", { folderId });

export const listFolders = (): Promise<FolderHandle[]> =>
  call<FolderHandle[]>("list_folders");

// most plugin commands take a single `req` payload holding the
// request struct (camelCase)
export const scopedReadDir = (
  folderId: string,
  path?: string,
): Promise<ScopedDirEntry[]> =>
  call<ScopedDirEntry[]>("read_dir", {
    req: { folderId, path: path ?? null },
  });

export const scopedReadFile = (
  folderId: string,
  path: string,
): Promise<Uint8Array> =>
  call<{ data: Uint8Array }>("read_file", {
    req: { folderId, path },
  }).then((r) => {
    // Vec<u8> arrives as a plain number[] over IPC — foliate needs real bytes
    const bytes =
      r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
    return bytes;
  });

export const scopedStat = (
  folderId: string,
  path: string,
): Promise<ScopedFileStat> =>
  call<ScopedFileStat>("stat", { req: { folderId, path } });
