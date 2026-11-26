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
