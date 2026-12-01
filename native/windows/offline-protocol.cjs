'use strict';
// Experimental, explicitly opt-in Electron HTTPS interception. This module is
// not wired into the app. It requires an exclusively owned session with no
// existing webRequest listener and no active pages during attach/detach. Service
// workers, cache, session state and the UI still require real integration work.
const { readSelection } = require('./offline-package-selection.cjs');
const { openVerifiedResources } = require('./offline-package-resources.cjs');
const NET_DISCONNECTED = -106;

function requestHandler(resources) {
  return (request, callback) => {
    let result;
    try {
      const headers = request.headers || {};
      const rangeKey = Object.keys(headers).find(key => key.toLowerCase() === 'range');
      const range = rangeKey && typeof headers[rangeKey] === 'string' ? headers[rangeKey] : '';
      result = resources.respond(request.url, request.method, range);
    } catch { return callback({ error: NET_DISCONNECTED }); }
    if (!result) return callback({ error: NET_DISCONNECTED });
    return callback({ statusCode: result.status, headers: result.headers, data: result.body || Buffer.alloc(0) });
  };
}

async function attachOfflineHttps({ session, storeRoot, trustedPublicKey }) {
  if (!trustedPublicKey) throw new Error('Offline trust is not configured');
  if (!session?.protocol || typeof session.protocol.interceptBufferProtocol !== 'function' ||
      typeof session.protocol.uninterceptProtocol !== 'function' || typeof session.protocol.isProtocolIntercepted !== 'function' ||
      typeof session.webRequest?.onBeforeRequest !== 'function') throw new Error('Unsupported Electron session');
  const staged = await readSelection(storeRoot, trustedPublicKey);
  if (!staged) throw new Error('No selected offline package');
  // Authenticate/inspect the exact snapshot loaded from the selected store.
  const resources = await openVerifiedResources(staged.bytes, staged.signature, trustedPublicKey);
  const protocol = session.protocol;
  if (protocol.isProtocolIntercepted('https')) throw new Error('HTTPS protocol already intercepted');
  if (!protocol.interceptBufferProtocol('https', requestHandler(resources))) throw new Error('HTTPS interception failed');
  try {
    // HTTPS is served exclusively by the interceptor. Block other network
    // schemes, including HTTP and WebSocket, instead of silently going online.
    session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      let allowed = false;
      try { allowed = new URL(details.url).protocol === 'https:'; } catch {}
      callback({ cancel: !allowed });
    });
  } catch (error) {
    protocol.uninterceptProtocol('https');
    throw error;
  }
  let attached = true;
  return Object.freeze({
    info: resources.info,
    detach() {
      if (!attached) return false;
      if (!protocol.uninterceptProtocol('https')) throw new Error('Could not restore HTTPS protocol');
      session.webRequest.onBeforeRequest(null);
      attached = false;
      return true;
    },
  });
}
module.exports = { attachOfflineHttps, requestHandler };
