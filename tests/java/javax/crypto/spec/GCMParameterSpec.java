package javax.crypto.spec;

/**
 * A stand-in for the JVM local check of `PcPhoneTransfer`, used by
 * `tests/helpers/java-check-local.sh`.
 *
 * <p>This is NOT a reimplementation of AES-GCM: it keeps the IV and the tag length, and on
 * Android the real class is the platform's. It exists only so the Android source can be compiled
 * and its non-cryptographic logic (the queue, the scope checks, the limits, the account check and
 * the answer) can be exercised on a machine without a device.
 */
public final class GCMParameterSpec {
 private final int tagBits;
 private final byte[] iv;

 public GCMParameterSpec(int tagBits, byte[] iv) {
  if (tagBits != 128) throw new IllegalArgumentException("this stand-in only knows a 128-bit tag");
  if (iv == null || iv.length != 12) throw new IllegalArgumentException("a 12-byte IV is required");
  this.tagBits = tagBits;
  this.iv = iv.clone();
 }

 public int getTLen() { return tagBits; }

 public byte[] getIV() { return iv.clone(); }
}
