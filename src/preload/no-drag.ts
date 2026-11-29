// Websites may not turn parts of themselves into "drag the window" areas.
//
// A site can mark an area with the CSS property `app-region: drag`. It is
// meant for a site's own desktop-app wrapper (its custom title bar). Chrome
// ignores it on ordinary pages; this browser's engine obeys it for every page
// it shows, so on such a site a click in that area moved the window instead
// of reaching the page, and buttons there did nothing (ChatGPT's search and
// sidebar buttons, for one).
//
// A user-level style rule outranks anything the page can write, including
// `!important` and inline styles. `none` is the property's resting value, so
// the engine has no regions to keep track of and the rule costs nothing.
import { webFrame } from 'electron'

// Only the page itself can create such areas; content embedded in it cannot
// (checked with real clicks), so embedded frames skip this and pay nothing.
if (process.isMainFrame) webFrame.insertCSS('*{-webkit-app-region:none!important;app-region:none!important}', { cssOrigin: 'user' })
