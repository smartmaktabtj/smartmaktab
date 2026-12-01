'use strict';
// Intentionally not configured. The release owner must pin independently
// verified Ed25519 PUBLIC keys in the Windows build before enabling offline use.
// Never put either private signing key in the application or this repository.
module.exports = Object.freeze({ packagePublicKey: null, grantPublicKey: null });
