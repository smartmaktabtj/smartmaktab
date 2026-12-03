package java.util;

/**
 * Shadow of `java.util.Base64` for the JVM local check only.
 *
 * <p>`javac` does not allow the JDK's `java.*` classes to be redefined, and this machine's only
 * available runtime cannot compile anything anyway — so this small, correct Base64 exists here
 * purely so that the Android stand-in (`tests/java/android/util/Base64.java`) and therefore
 * `PcPhoneTransfer` can be compiled and exercised locally with base64 that really works.
 *
 * <p>It is never used in CI: there the real JDK is present, this directory is not on the source
 * path, and `javac` uses `java.util.Base64` from the platform. Nothing in the application is
 * affected by this file, and no test asserts anything about it.
 */
public final class Base64 {

 private static final char[] ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
 private static final int[] INDEX = new int[128];

 static {
  java.util.Arrays.fill(INDEX, -1);
  for (int i = 0; i < ALPHABET.length; i++) INDEX[ALPHABET[i]] = i;
 }

 private Base64() {}

 public static byte[] getDecoded(String text) { return new Decoder().decode(text); }

 public static String getEncoded(byte[] bytes) { return new Encoder().encode(bytes); }

 public static Encoder getEncoder() { return new Encoder(); }

 public static Decoder getDecoder() { return new Decoder(); }

 public static final class Encoder {
  public String encodeToString(byte[] bytes) { return encode(bytes); }
  public String encode(byte[] bytes) {
   StringBuilder out = new StringBuilder((bytes.length + 2) / 3 * 4);
   for (int i = 0; i < bytes.length; i += 3) {
    int b0 = bytes[i] & 0xff;
    int b1 = i + 1 < bytes.length ? bytes[i + 1] & 0xff : -1;
    int b2 = i + 2 < bytes.length ? bytes[i + 2] & 0xff : -1;
    out.append(ALPHABET[b0 >> 2]);
    out.append(ALPHABET[((b0 & 0x03) << 4) | (b1 >= 0 ? b1 >> 4 : 0)]);
    out.append(b1 >= 0 ? ALPHABET[((b1 & 0x0f) << 2) | (b2 >= 0 ? b2 >> 6 : 0)] : '=');
    out.append(b2 >= 0 ? ALPHABET[b2 & 0x3f] : '=');
   }
   return out.toString();
  }
 }

 public static final class Decoder {
  public byte[] decode(String text) { return Base64.decode(text); }
 }

 static byte[] decode(String text) {
  if (text == null) throw new IllegalArgumentException("null input");
  int end = text.length();
  while (end > 0 && text.charAt(end - 1) == '=') end--;
  byte[] out = new byte[end * 3 / 4 + 2];
  int buffer = 0, bits = 0, at = 0;
  for (int i = 0; i < end; i++) {
   char letter = text.charAt(i);
   int value = letter < 128 ? INDEX[letter] : -1;
   if (value < 0) throw new IllegalArgumentException("bad base-64");
   buffer = (buffer << 6) | value;
   bits += 6;
   if (bits >= 8) {
    bits -= 8;
    out[at++] = (byte) ((buffer >> bits) & 0xff);
   }
  }
  byte[] exact = new byte[at];
  System.arraycopy(out, 0, exact, 0, at);
  return exact;
 }
}
