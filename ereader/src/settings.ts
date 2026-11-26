import { LazyStore } from "@tauri-apps/plugin-store";

// Persistent settings, stored in the app data directory.
const store = new LazyStore("settings.json");

export async function getFolder(): Promise<string | null> {
  return (await store.get<string>("folder")) ?? null;
}

export async function saveFolder(path: string): Promise<void> {
  await store.set("folder", path);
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
  return (await store.get<ReadingPosition>(`reading:${key}`)) ?? null;
}

export async function saveReadingPosition(
  key: string,
  position: ReadingPosition,
): Promise<void> {
  await store.set(`reading:${key}`, position);
}
