package tj.smartmaktab.app;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

/** JVM coverage for the bounded app-private ZIP/SIG cache used by the QR sender. */
public final class OfflineSyncPackageCacheTest {
 private static void check(boolean value, String message) {
  if (!value) throw new AssertionError(message);
 }

 public static void main(String[] args) throws Exception {
  Path temporary = Files.createTempDirectory("sm-offline-sync-cache-test-");
  try {
   Path appFiles = Files.createDirectory(temporary.resolve("app-files"));
   File archive = temporary.resolve("incoming.zip").toFile();
   File signature = temporary.resolve("incoming.sig").toFile();
   byte[] archiveBytes = "bounded zip fixture".getBytes(java.nio.charset.StandardCharsets.UTF_8);
   byte[] signatureBytes = "signed fixture".getBytes(java.nio.charset.StandardCharsets.UTF_8);
   Files.write(archive.toPath(), archiveBytes);
   Files.write(signature.toPath(), signatureBytes);
   OfflineWebRelease release = offlineRelease("1.2.3", archiveBytes.length, signatureBytes.length);
   OfflineWebRelease.DownloadedFiles downloads = new OfflineWebRelease.DownloadedFiles(archive, signature);
   Context context = new Context(appFiles.toFile());

   check(!OfflineSyncPackageCache.hasReadyMarker(context), "cache should not be ready before an explicit store");
   OfflineSyncPackageCache.Pair stored = OfflineSyncPackageCache.store(context, downloads, release);
   check(OfflineSyncPackageCache.hasReadyMarker(context), "store should publish the ready marker");
   check(stored.version.equals("1.2.3"), "stored version should be manifest-bound");
   check(stored.archiveName.equals("SmartMaktab-1.2.3-Web.zip"), "archive name should be canonical");
   check(stored.signatureName.equals("SmartMaktab-1.2.3-Web.sig"), "signature name should be canonical");
   check(Arrays.equals(Files.readAllBytes(stored.archive.toPath()), archiveBytes), "archive bytes should be copied exactly");
   check(Arrays.equals(Files.readAllBytes(stored.signature.toPath()), signatureBytes), "signature bytes should be copied exactly");
   check(OfflineSyncPackageCache.read(context).archiveSha256.equals(stored.archiveSha256), "read should re-verify stored bytes");

   Files.write(stored.archive.toPath(), new byte[]{'!'}, java.nio.file.StandardOpenOption.APPEND);
   try {
    OfflineSyncPackageCache.read(context);
    throw new AssertionError("tampered app-private cache must be refused");
   } catch (IOException expected) {
    check("cache_corrupt".equals(expected.getMessage()), "tampering should fail with cache_corrupt");
   }
   System.out.println("OfflineSyncPackageCacheTest: OK");
  } finally {
   deleteTree(temporary.toFile());
  }
 }

 private static OfflineWebRelease offlineRelease(String version, long archiveSize, long signatureSize) throws Exception {
  Constructor<OfflineWebRelease> constructor = OfflineWebRelease.class.getDeclaredConstructor(
    String.class, String.class, String.class, long.class, long.class);
  constructor.setAccessible(true);
  return constructor.newInstance("smartmaktabtj/smartmaktab", "windows-v" + version, version, archiveSize, signatureSize);
 }

 private static void deleteTree(File file) {
  if (file.isDirectory()) {
   File[] children = file.listFiles();
   if (children != null) for (File child : children) deleteTree(child);
  }
  file.delete();
 }
}
