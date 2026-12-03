package android.util;

/**
 * A stand-in for `android.util.Base64`, for the JVM local check of the transfer code.
 *
 * <p>`android.util.Base64.decode` throws `IllegalArgumentException` on bad input and accepts
 * missing padding; this mirrors that, so the code under test sees the same behaviour it sees on a
 * phone: a damaged file must be a refusal, not a crash.
 */
public final class Base64 {

 public static final int NO_WRAP = 2;
 public static final int DEFAULT = 0;

 private Base64() {}

 public static byte[] decode(String text, int flags) {
  if (text == null) throw new IllegalArgumentException("input is null");
  String padded = text;
  int remainder = padded.length() % 4;
  if (remainder > 0) {
   StringBuilder builder = new StringBuilder(padded);
   for (int i = 0; i < 4 - remainder; i++) builder.append('=');
   padded = builder.toString();
  }
  try {
   return java.util.Base64.getDecoder().decode(padded);
  } catch (IllegalArgumentException error) {
   // android.util.Base64 says "bad base-64"; anything not decodable is the same to a caller.
   throw new IllegalArgumentException("bad base-64", error);
  }
 }

 public static String encodeToString(byte[] bytes, int flags) {
  return bytes == null ? "" : java.util.Base64.getEncoder().encodeToString(bytes);
 }

 public static String encode(byte[] bytes, int flags) {
  return encodeToString(bytes, flags);
}
}
