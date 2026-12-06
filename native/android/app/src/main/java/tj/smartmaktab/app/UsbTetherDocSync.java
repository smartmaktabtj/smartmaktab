package tj.smartmaktab.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/** Raw TCP transport for one encrypted document-sync envelope over USB tethering only. */
final class UsbTetherDocSync {
 static final int MAX_FRAME_BYTES = 64 * 1024 * 1024;
 private static final int CONNECT_TIMEOUT_MS = 15000;
 private static final int READ_TIMEOUT_MS = 120000;

 private UsbTetherDocSync() {}

 static boolean isPrivateIpv4(String value) {
  if (value == null) return false;
  String[] parts = value.split("\\.", -1);
  if (parts.length != 4) return false;
  int[] octets = new int[4];
  try {
   for (int i = 0; i < 4; i++) {
    if (parts[i].isEmpty() || parts[i].length() > 3 || (parts[i].length() > 1 && parts[i].charAt(0) == '0')) return false;
    octets[i] = Integer.parseInt(parts[i]);
    if (octets[i] < 0 || octets[i] > 255) return false;
   }
  } catch (NumberFormatException ignored) { return false; }
  return octets[0] == 10 || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] == 192 && octets[1] == 168);
 }

 static String exchange(String host, int port, String encryptedEnvelope) throws IOException {
  if (!isPrivateIpv4(host) || port < 1024 || port > 65535 || encryptedEnvelope == null) throw new IllegalArgumentException("invalid_endpoint");
  byte[] payload = (encryptedEnvelope + "\n").getBytes(StandardCharsets.UTF_8);
  if (payload.length > MAX_FRAME_BYTES) throw new IllegalArgumentException("too_large");
  try (Socket socket = new Socket()) {
   socket.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
   socket.setSoTimeout(READ_TIMEOUT_MS);
   socket.setTcpNoDelay(true);
   return exchangeConnected(socket, payload);
  }
 }

 // Package-private so the JVM test can use loopback; production always enters via exchange(),
 // which refuses non-private addresses and opens the socket itself.
 static String exchangeConnected(Socket socket, String encryptedEnvelope) throws IOException {
  if (encryptedEnvelope == null) throw new IllegalArgumentException("empty_payload");
  byte[] payload = (encryptedEnvelope + "\n").getBytes(StandardCharsets.UTF_8);
  if (payload.length > MAX_FRAME_BYTES) throw new IllegalArgumentException("too_large");
  return exchangeConnected(socket, payload);
 }

 private static String exchangeConnected(Socket socket, byte[] payload) throws IOException {
  BufferedOutputStream out = new BufferedOutputStream(socket.getOutputStream());
  out.write(payload);
  out.flush();
  socket.shutdownOutput();
  BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
  ByteArrayOutputStream response = new ByteArrayOutputStream();
  byte[] buffer = new byte[16384];
  int total = 0;
  for (int n; (n = in.read(buffer)) != -1;) {
   total += n;
   if (total > MAX_FRAME_BYTES) throw new IOException("response_too_large");
   int end = -1;
   for (int i = 0; i < n; i++) if (buffer[i] == '\n') { end = i; break; }
   if (end >= 0) {
    response.write(buffer, 0, end);
    break;
   }
   response.write(buffer, 0, n);
  }
  String answer = response.toString("UTF-8");
  if (answer.isEmpty()) throw new IOException("empty_response");
  return answer;
 }
}
