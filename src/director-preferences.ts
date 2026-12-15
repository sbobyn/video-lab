// Optional workspace preferences must never prevent a server-owned project from opening.
export function preferenceStore(access: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const memory = new Map<string, string | null>();
  return {
    getItem(key: string) { if (memory.has(key)) return memory.get(key) ?? null; try { return access().getItem(key); } catch { return null; } },
    setItem(key: string, value: string) { memory.set(key, value); try { access().setItem(key, value); } catch { /* session-only preference */ } },
    removeItem(key: string) { memory.set(key, null); try { access().removeItem(key); } catch { /* session-only preference */ } },
  };
}
export const preferences = preferenceStore(() => globalThis.localStorage);
export function stringList(value: string | null): string[] {
  try { const parsed: unknown = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []; }
  catch { return []; }
}
export function booleanRecord(value: string | null): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'boolean')) : {};
  } catch { return {}; }
}
