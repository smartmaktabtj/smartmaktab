'use strict';
// Pinned Ed25519 PUBLIC keys for offline package verification and offline grant verification.
// Private keys are stored strictly outside this repository.
const packagePublicKey = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAIvJDbiTryd9UNWfAQ10FiaTyI1xAUscTD/A6yG++WU4=\n-----END PUBLIC KEY-----\n";
const grantPublicKey = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAh/ZTZhJXt7chKG2uYSb7Ds+OwNu9+OJsKrYhVnZlOv0=\n-----END PUBLIC KEY-----\n";
module.exports = Object.freeze({ packagePublicKey, grantPublicKey });
