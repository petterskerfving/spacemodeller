/**
 * Scene only: the palette, the panel and the controls over the 3D view are hidden so
 * only the scene shows, for recording a video. It lives in the page's state and is
 * never saved, so a reload brings the panels back.
 */

/** The key that hides the panels and brings them back. */
export const SCENE_ONLY_KEY = "h";

type KeyLike = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "repeat"
> & { target: EventTarget | null };

/** Whether a key press toggles scene only: H with no modifier, outside a text field. */
export function togglesSceneOnly(e: KeyLike): boolean {
  if (e.key.toLowerCase() !== SCENE_ONLY_KEY) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return false;
  return !typing(e.target);
}

function typing(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
