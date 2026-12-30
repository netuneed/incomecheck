import { useEffect, useRef } from 'react';

type BackHandler = () => boolean;

interface RegisteredEntry {
  id: number;
  handler: BackHandler;
}

let nextEntryId = 1;
const backStack: RegisteredEntry[] = [];

export function pushAndroidBackHandler(handler: BackHandler): () => void {
  const id = nextEntryId++;
  backStack.push({ id, handler });
  return () => {
    const idx = backStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      backStack.splice(idx, 1);
    }
  };
}

export function dispatchAndroidBackStack(): boolean {
  for (let i = backStack.length - 1; i >= 0; i -= 1) {
    const entry = backStack[i];
    if (entry && entry.handler()) {
      return true;
    }
  }
  return false;
}

export function useAndroidBack(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return pushAndroidBackHandler(() => {
      onBackRef.current();
      return true;
    });
  }, [active]);
}
