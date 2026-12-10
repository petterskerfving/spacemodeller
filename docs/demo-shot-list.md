# Demo video: shot list (90 seconds)

A screen recording of building a shelf in `packages/web`. Each line has what to do and one sentence to say. Times are a guide.

## Before recording

- Run `pnpm --filter @space-model/web dev` and open the page in a browser window of about 1440 × 900, so the 3D view is wide.
- Rehearse once. The first pin goes in the panel whose holes face you, in the **third hole from the front edge** (the edge nearest you), about a third of the way up. A shelf's seats sit over the third hole from the front and the second from the back. A first pin anywhere else gives a shelf that sticks out, which still works but looks odd.
- Holes on both panels show through the parts, so you never need to orbit. Reload the page to start again.
- Hovering always previews and never commits, so you can take your time finding a hole.

## Shots

| # | Time | Do | Say |
| --- | --- | --- | --- |
| 1 | 0:00–0:08 | Page as loaded: two side panels, the parts on the left, the bill of materials on the right. | "This is a bookcase in an information model; the 3D you see is just one view of it." |
| 2 | 0:08–0:16 | Click **Shelf pin** in the palette. The holes light up. | "When I pick a part, every connector it's compatible with lights up; that comes from the catalogue, not the UI." |
| 3 | 0:16–0:24 | Hover the third hole from the front edge (a ghost pin appears), click. | "Hovering asks the model what would happen; clicking sends the commands." |
| 4 | 0:24–0:36 | Click **Shelf**, hover the pin (a ghost shelf appears), click. Point at **Incomplete**: three seats not connected. | "A shelf on one pin is allowed: the model accepts partial work and tells me what's still missing." |
| 5 | 0:36–0:52 | Click **Shelf pin**. Three holes are now orange: the ones under the open seats. Hover one ("snaps here with 2 connections"), click; then the other two. **Incomplete** goes to "Nothing missing". | "Orange means the pin would also complete something already there; each one snaps into its hole and under the shelf at once." |
| 6 | 0:52–1:02 | Pick **Shelf pin**, click a hole in the middle of the same row, under the shelf. Pick **Shelf** and hover that pin: the status turns red, "Won't fit: shelf-2 overlaps shelf-1". | "The rules live in the model, not the view; it says no and why." |
| 7 | 1:02–1:12 | Press ⌘Z three times: the middle pin and the two pins on the far panel go. The steps list and the bill of materials shrink, and **Incomplete** lists two open seats again. | "Every change is a command, so undo is just history." |
| 8 | 1:12–1:30 | Rebuild one step, or leave the scene; point at the bill of materials and the line "N commands in the log". End on the spec or the repo if you cut to it. | "This view took a day and didn't change the core; the same commands drive the CLI, and next is a server so the model can be shared." |

## If time is short

Cut shot 6 first, then shot 8's cut-away. Shots 2 to 5 and 7 cover the four things the page does.
