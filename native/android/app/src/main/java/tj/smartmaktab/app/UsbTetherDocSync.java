package tj.smartmaktab.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStreamWriter;
import java.security.MessageDigest;
import java.security.GeneralSecurityException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** One-shot raw TCP transport for encrypted document sync and optional signed-package payloads. */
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

 interface ProgressListener { void onProgress(long sent,long total); }

 /** Streams the encrypted documents plus an independently signed ZIP/SIG pair to the PC. */
 static String exchangeBundle(String host,int port,String encryptedEnvelope,String accessCode,
    OfflineSyncPackageCache.Pair files,ProgressListener progress) throws IOException {
  if(!isPrivateIpv4(host)||port<1024||port>65535||encryptedEnvelope==null||files==null)throw new IllegalArgumentException("invalid_endpoint");
  if(encryptedEnvelope.length()>MAX_FRAME_BYTES||encryptedEnvelope.indexOf('\n')>=0||!encryptedEnvelope.trim().startsWith("{")||!encryptedEnvelope.trim().endsWith("}"))throw new IllegalArgumentException("invalid_document_frame");
  String code=normalizeTransferCode(accessCode);if(code==null)throw new IllegalArgumentException("invalid_code");
  if(!files.archive.isFile()||!files.signature.isFile()||files.archive.length()<1||files.archive.length()>OfflineSyncPackageCache.MAX_ARCHIVE_BYTES||
     files.signature.length()<1||files.signature.length()>OfflineSyncPackageCache.MAX_SIGNATURE_BYTES)throw new IllegalArgumentException("invalid_package_files");
  if(!files.archiveName.matches("SmartMaktab-[0-9]+\\.[0-9]+\\.[0-9]+-Web\\.zip")||
     !files.signatureName.equals(files.archiveName.substring(0,files.archiveName.length()-3)+"sig"))throw new IllegalArgumentException("invalid_package_names");
  long archiveSize=files.archive.length(),signatureSize=files.signature.length(),total=archiveSize+signatureSize;
  String proof=packageProof(code,files,archiveSize,signatureSize);
  try(Socket socket=new Socket()){
   socket.connect(new InetSocketAddress(host,port),CONNECT_TIMEOUT_MS);socket.setSoTimeout(READ_TIMEOUT_MS);socket.setTcpNoDelay(true);
   BufferedOutputStream out=new BufferedOutputStream(socket.getOutputStream());
   OutputStreamWriter writer=new OutputStreamWriter(out,StandardCharsets.UTF_8);
   writer.write("{\"format\":\"smartmaktab.direct-sync.bundle.v1\",\"documents\":");
   writer.write(encryptedEnvelope);
   writer.write(",\"offlinePackage\":{\"archiveName\":\"");writer.write(files.archiveName);
   writer.write("\",\"archiveSize\":");writer.write(Long.toString(archiveSize));
   writer.write(",\"archiveSha256\":\"");writer.write(files.archiveSha256);
   writer.write("\",\"signatureName\":\"");writer.write(files.signatureName);
   writer.write("\",\"signatureSize\":");writer.write(Long.toString(signatureSize));
   writer.write(",\"signatureSha256\":\"");writer.write(files.signatureSha256);
   writer.write("\",\"proof\":\"");writer.write(proof);writer.write("\"}}\n");writer.flush();
   long sent=streamFile(files.archive,out,archiveSize,files.archiveSha256,0,total,progress);
   streamFile(files.signature,out,signatureSize,files.signatureSha256,sent,total,progress);
   out.flush();socket.shutdownOutput();return readResponse(socket);
  }
 }

 private static long streamFile(File file,java.io.OutputStream out,long expected,String expectedHash,long offset,long total,ProgressListener progress)throws IOException{
  MessageDigest digest;try{digest=MessageDigest.getInstance("SHA-256");}catch(GeneralSecurityException error){throw new IOException(error);}
  long count=0;byte[] buffer=new byte[65536];
  try(BufferedInputStream in=new BufferedInputStream(new FileInputStream(file))){
   for(int n;(n=in.read(buffer))!=-1;){count+=n;if(count>expected)throw new IOException("package_size_changed");out.write(buffer,0,n);digest.update(buffer,0,n);if(progress!=null)progress.onProgress(offset+count,total);}
  }
  if(count!=expected||!hex(digest.digest()).equals(expectedHash))throw new IOException("package_digest_changed");
  return offset+count;
 }

 private static String readResponse(Socket socket)throws IOException{
  BufferedInputStream in=new BufferedInputStream(socket.getInputStream());ByteArrayOutputStream response=new ByteArrayOutputStream();byte[] buffer=new byte[16384];int total=0;
  for(int n;(n=in.read(buffer))!=-1;){total+=n;if(total>MAX_FRAME_BYTES+128*1024)throw new IOException("response_too_large");int end=-1;for(int i=0;i<n;i++)if(buffer[i]=='\n'){end=i;break;}if(end>=0){response.write(buffer,0,end);return response.toString("UTF-8");}response.write(buffer,0,n);}
  if(response.size()==0)throw new IOException("empty_response");return response.toString("UTF-8");
 }
 private static String normalizeTransferCode(String input){if(input==null)return null;String cleaned=input.toUpperCase(java.util.Locale.ROOT).replaceAll("[^0-9A-Z]","");if(!cleaned.matches("[23456789A-KM-NP-Z]{9}"))return null;return cleaned;}
 private static String packageProof(String code,OfflineSyncPackageCache.Pair pair,long archiveSize,long signatureSize)throws IOException{
  try{
   byte[] keyMaterial=("SmartMaktab direct sync signed-package v1\0"+code).getBytes(StandardCharsets.UTF_8);
   byte[] key=MessageDigest.getInstance("SHA-256").digest(keyMaterial);
   String input="smartmaktab.direct-sync.bundle.v1\n"+pair.archiveName+"\n"+archiveSize+"\n"+pair.archiveSha256+"\n"+pair.signatureName+"\n"+signatureSize+"\n"+pair.signatureSha256;
   Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(key,"HmacSHA256"));return hex(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
  }catch(GeneralSecurityException error){throw new IOException(error);}
 }
 private static String hex(byte[] bytes){StringBuilder out=new StringBuilder(bytes.length*2);for(byte b:bytes)out.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return out.toString();}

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
