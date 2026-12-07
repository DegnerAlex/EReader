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

import { LazyStore } from "@tauri-apps/plugin-store";
import type { GpuMode } from "./components/BookReader/llm";

export type { GpuMode };

// Persistent settings, stored in the app data directory.
const store = new LazyStore("settings.json");

export async function getFolder(): Promise<string | null> {
  return (await store.get<string>("folder")) ?? null;
}

export async function saveFolder(path: string): Promise<void> {
  await store.set("folder", path);
}

// mobile: the picked folder as a scoped-storage handle (id + display name)
export interface FolderRef {
  id: string;
  name: string;
}

export async function getFolderHandle(): Promise<FolderRef | null> {
  return (await store.get<FolderRef>("folderHandle")) ?? null;
}

export async function saveFolderHandle(ref: FolderRef): Promise<void> {
  await store.set("folderHandle", ref);
}

export async function getTextScale(): Promise<number | null> {
  return (await store.get<number>("textScale")) ?? null;
}

export async function saveTextScale(scale: number): Promise<void> {
  await store.set("textScale", scale);
}

export async function getTocOpen(): Promise<boolean | null> {
  return (await store.get<boolean>("tocOpen")) ?? null;
}

export async function saveTocOpen(open: boolean): Promise<void> {
  await store.set("tocOpen", open);
}

export interface ReadingPosition {
  cfi?: string;
  fraction?: number;
}

export async function getReadingPosition(
  key: string,
): Promise<ReadingPosition | null> {
  try {
    return (await store.get<ReadingPosition>(`reading:${key}`)) ?? null;
  } catch (e) {
    console.error("[settings] store.get failed:", (e as Error)?.stack ?? e);
    throw e;
  }
}

export async function saveReadingPosition(
  key: string,
  position: ReadingPosition,
): Promise<void> {
  await store.set(`reading:${key}`, position);
}

export async function getLineHeight(): Promise<number | null> {
  return (await store.get<number>("lineHeight")) ?? null;
}

export async function saveLineHeight(value: number): Promise<void> {
  await store.set("lineHeight", value);
}

export async function getReadingBackground(): Promise<string | null> {
  return (await store.get<string>("readingBackground")) ?? null;
}

export async function saveReadingBackground(value: string): Promise<void> {
  await store.set("readingBackground", value);
}

export type SortDir = "off" | "asc" | "desc";

const sortDirs: SortDir[] = ["off", "asc", "desc"];

export async function getNameSort(): Promise<SortDir> {
  const value = await store.get<string>("nameSort");
  return sortDirs.includes(value as SortDir) ? (value as SortDir) : "asc";
}

export async function saveNameSort(value: SortDir): Promise<void> {
  await store.set("nameSort", value);
}

export async function getDateSort(): Promise<SortDir> {
  const value = await store.get<string>("dateSort");
  return sortDirs.includes(value as SortDir) ? (value as SortDir) : "off";
}

export async function saveDateSort(value: SortDir): Promise<void> {
  await store.set("dateSort", value);
}

export async function getDeepScan(): Promise<boolean> {
  return (await store.get<boolean>("deepScan")) === true;
}

export async function saveDeepScan(value: boolean): Promise<void> {
  await store.set("deepScan", value);
}

// target language for the selection-translate popup (LLM)
export async function getTranslateLang(): Promise<string | null> {
  return (await store.get<string>("translateLang")) ?? null;
}

export async function saveTranslateLang(value: string): Promise<void> {
  await store.set("translateLang", value);
}

// on-device LLM selected in the model picker ("gemma3-270m" | "gemma3-1b" |
// "gemma2-2b")
export async function getLlmModel(): Promise<string | null> {
  return (await store.get<string>("llmModel")) ?? null;
}

export async function saveLlmModel(value: string): Promise<void> {
  await store.set("llmModel", value);
}

// GPU preference for the on-device LLM ("auto" | "cpu" | "gpu")
export async function getLlmGpu(): Promise<GpuMode | null> {
  const value = await store.get<string>("llmGpu");
  return value === "cpu" || value === "gpu" ? value : "auto";
}

export async function saveLlmGpu(value: GpuMode): Promise<void> {
  await store.set("llmGpu", value);
}


