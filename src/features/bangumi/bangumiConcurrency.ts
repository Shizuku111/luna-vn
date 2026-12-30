import { BANGUMI_MAX_CONCURRENT } from "./constants";

let bangumiMaxConcurrent = BANGUMI_MAX_CONCURRENT;
const listeners = new Set<() => void>();

export function getBangumiMaxConcurrent() {
  return bangumiMaxConcurrent;
}

export function setBangumiMaxConcurrent(value: number) {
  if (value === bangumiMaxConcurrent) return;
  bangumiMaxConcurrent = value;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBangumiMaxConcurrency(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
