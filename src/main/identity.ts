import type { BeforeSendResponse, OnBeforeSendHeadersListenerDetails, Session, WebRequestFilter } from 'electron'
import { brandHeader, chromiumBrands, hintPlatform, isGoogleSignIn, sendsClientHints } from '../shared/identity'

// What this browser tells websites about itself (see shared/identity.ts for
// the reasoning). Electron sets the User-Agent string; two things are put
// right here, in the request headers of every profile:
//
//   - Page and frame loads go out of Electron with no client-hint headers at
//     all, though any Chromium browser sends Sec-CH-UA, Sec-CH-UA-Mobile and
//     Sec-CH-UA-Platform with them. A "Chrome 156" that leaves them out stands
//     out to bot checks. They are added, with the values Chromium itself puts
//     on every other request.
//   - Requests to Google's sign-in hosts carry the app's own, unedited
//     User-Agent, with its name in it.

const SEC_CH_UA = brandHeader(chromiumBrands(Number(process.versions.chrome.split('.')[0])))
const SEC_CH_UA_PLATFORM = `"${hintPlatform(process.platform)}"`

/** `ownUserAgent`: Electron's User-Agent for this app before it was made to look like plain Chrome. */
export function attachIdentityHeaders(ses: Session, ownUserAgent: string, opts: { everyRequest?: boolean } = {}): void {
  // Every request that passes through here costs the browser a round trip, and
  // nearly all of them (images, scripts, data) need nothing changed. So
  // normally only page and frame loads come through. A sign-in at Google is
  // the exception: all of its requests carry the app's own User-Agent, so
  // from the moment one of Google's sign-in pages is asked for, everything
  // comes through, until no request has gone to those hosts for a while.
  let everything = false
  let lastSignIn = 0
  const documentsOnly = () => {
    everything = false
    ses.webRequest.onBeforeSendHeaders(DOCUMENTS, listener)
  }
  const widen = () => {
    everything = true
    ses.webRequest.onBeforeSendHeaders(listener)
    const check = () => {
      const quietFor = Date.now() - lastSignIn
      if (quietFor >= SIGN_IN_QUIET_MS) documentsOnly()
      else setTimeout(check, SIGN_IN_QUIET_MS - quietFor + 1000).unref()
    }
    setTimeout(check, SIGN_IN_QUIET_MS + 1000).unref()
  }
  const listener = (details: OnBeforeSendHeadersListenerDetails, callback: (response: BeforeSendResponse) => void) => {
    const headers = details.requestHeaders
    let changed = false
    if (headers['sec-ch-ua'] === undefined) {
      const isDocument = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame'
      if (isDocument && sendsClientHints(details.url)) {
        headers['sec-ch-ua'] = SEC_CH_UA
        headers['sec-ch-ua-mobile'] = '?0'
        headers['sec-ch-ua-platform'] = SEC_CH_UA_PLATFORM
        changed = true
      }
    }
    if (isGoogleSignIn(details.url)) {
      headers['User-Agent'] = ownUserAgent
      changed = true
      lastSignIn = Date.now()
      if (!everything && !opts.everyRequest) widen()
    }
    callback(changed ? { requestHeaders: headers } : {})
  }
  // The interface's own profile only ever fetches site icons: few requests, none
  // of them a page, so it simply sees them all.
  if (opts.everyRequest) ses.webRequest.onBeforeSendHeaders(listener)
  else documentsOnly()
}

const DOCUMENTS: WebRequestFilter = { urls: ['<all_urls>'], types: ['mainFrame', 'subFrame'] }
const SIGN_IN_QUIET_MS = 3 * 60_000
