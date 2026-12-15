"use client";

import { toast } from "sonner";

/*
 * Saving tenant records to the API. Saves of one record go out one at a time and always send the
 * record as it is in the store at that moment, so a quick "save, then confirm" can never be
 * overwritten by the older request arriving last.
 */

export async function tenantApi<T>(base: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/tenant/${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof result === "object" && result !== null && "message" in result ? String((result as { message: unknown }).message) : "";
    throw new Error(message || `Could not save (${response.status})`);
  }
  return result as T;
}

export function createRecordSync<K extends string>(opts: {
  base: string;
  /** Only sync while a tenant is signed in. */
  enabled: () => boolean;
  /** The record as it is now (undefined if it was removed). */
  current: (kind: K, id: string) => object | undefined;
  /** The server's copy (with its issued number). */
  onSaved: (kind: K, id: string, saved: Record<string, unknown>) => void;
  /** Called after a failed save, to reload from the server. */
  onError: () => void;
}) {
  const queue = new Map<string, { running: boolean; again: boolean }>();

  return function save(kind: K, id: string) {
    if (!opts.enabled()) return;
    const key = `${kind}:${id}`;
    const entry = queue.get(key);
    if (entry?.running) {
      entry.again = true;
      return;
    }
    const state = { running: true, again: false };
    queue.set(key, state);
    void (async () => {
      try {
        do {
          state.again = false;
          const record = opts.current(kind, id);
          if (!record) break;
          const saved = await tenantApi<Record<string, unknown>>(opts.base, `/${kind}/${encodeURIComponent(id)}`, "PUT", { record });
          opts.onSaved(kind, id, saved);
        } while (state.again);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not save the change");
        opts.onError();
      } finally {
        queue.delete(key);
      }
    })();
  };
}
