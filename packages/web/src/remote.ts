// The web view as a client of the model server: the shared client (opening a model,
// sending actions, undo and redo), and an event stream for what others send.

import { type Remote, url } from "@space-model/client";
import type { LogEntry } from "@space-model/core";

export * from "@space-model/client";

/**
 * Calls `onEntries` with every batch of entries after the first `after`, and `onDeleted`
 * once if the model is deleted, after which the stream is closed rather than reopened.
 */
export function listen(
  remote: Remote,
  after: number,
  onEntries: (entries: readonly LogEntry[]) => void,
  onDeleted: () => void = () => {},
): () => void {
  const events = new EventSource(url(remote, `/events?after=${after}`));
  events.addEventListener("entries", (e) => {
    onEntries(JSON.parse((e as MessageEvent<string>).data) as LogEntry[]);
  });
  events.addEventListener("deleted", () => {
    events.close();
    onDeleted();
  });
  return () => events.close();
}
