/// <reference lib="dom" />
// Tells the browser "the person just clicked or pressed a key in this page",
// which is what entitles a page to open a window (see shared/window-open.ts).
// Only real input counts (not events a script made up), and at most a couple
// of messages a second however fast you type.
import { ipcRenderer } from 'electron'
import { GESTURE_CHANNEL } from '../shared/window-open'

let last = 0
const report = (e: Event) => {
  if (!e.isTrusted) return
  const now = Date.now()
  if (now - last < 400) return
  last = now
  ipcRenderer.send(GESTURE_CHANNEL)
}
for (const type of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(type, report, { capture: true, passive: true })
