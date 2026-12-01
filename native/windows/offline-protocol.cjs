'use strict';
// Experimental, explicitly opt-in Electron HTTPS interception. This module is
// not wired into the app. It blocks non-package HTTPS requests while attached;
// other schemes, web sockets, service workers, session state and the UI must be
// addressed before any real app integration.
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
      typeof session.protocol.uninterceptProtocol !== 'function' || typeof session.protocol.isProtocolIntercepted !== 'function') throw new Error('Unsupported Electron protocol');
  const staged = await readSelection(storeRoot, trustedPublicKey);
  if (!staged) throw new Error('No selected offline package');
  // Authenticate/inspect the exact snapshot loaded from the selected store.
  const resources = await openVerifiedResources(staged.bytes, staged.signature, trustedPublicKey);
  const protocol = session.protocol;
  if (protocol.isProtocolIntercepted('https')) throw new Error('HTTPS protocol already intercepted');
  if (!protocol.interceptBufferProtocol('https', requestHandler(resources))) throw new Error('HTTPS interception failed');
  let attached = true;
  return Object.freeze({
    info: resources.info,
    detach() {
      if (!attached) return false;
      if (!protocol.uninterceptProtocol('https')) throw new Error('Could not restore HTTPS protocol');
      attached = false;
      return true;
    },
  });
}
module.exports = { attachOfflineHttps, requestHandler };
