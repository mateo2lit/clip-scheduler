// Remembers in this browser which video shape was picked, and that captions have been dragged once.
import { CONVERT_MODE_OPTIONS, DEFAULT_CONVERT_MODE, type ConvertMode } from "@/app/ai-clips/types";

const SHAPE_KEY = "clipdash.aiClips.videoShape";
const DRAGGED_KEY = "clipdash.aiClips.captionsDragged";

type Reads = Pick<Storage, "getItem">;
type Writes = Pick<Storage, "setItem">;

const read = (key: string, store?: Reads) => { try { return (store ?? window.localStorage).getItem(key); } catch { return null; } };
const write = (key: string, value: string, store?: Writes) => {
  try { (store ?? window.localStorage).setItem(key, value); } catch { /* storage full or blocked: not worth an error */ }
};

export const saveVideoShape = (mode: ConvertMode, store?: Writes): void => write(SHAPE_KEY, mode, store);

export function loadVideoShape(store?: Reads): ConvertMode {
  const saved = read(SHAPE_KEY, store);
  return CONVERT_MODE_OPTIONS.find((o) => o.value === saved)?.value ?? DEFAULT_CONVERT_MODE;
}

export const saveHasDragged = (store?: Writes): void => write(DRAGGED_KEY, "1", store);
export const loadHasDragged = (store?: Reads): boolean => read(DRAGGED_KEY, store) === "1";
