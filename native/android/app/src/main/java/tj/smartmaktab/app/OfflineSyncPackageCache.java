package tj.smartmaktab.app;

import android.content.Context;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Pattern;

/** App-private, bounded cache for a signed ZIP/SIG pair explicitly prepared for PC sync. */
final class OfflineSyncPackageCache {
 static final long MAX_ARCHIVE_BYTES=150L*1024L*1024L;
 static final long MAX_SIGNATURE_BYTES=4096L;
 private static final Pattern VERSION=Pattern.compile("^(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})$");
 private static final Pattern HASH=Pattern.compile("^[a-f0-9]{64}$");

 static final class Pair {
  final String version,archiveName,signatureName,archiveSha256,signatureSha256;
  final File archive,signature;
  Pair(String version,String archiveName,String signatureName,String archiveSha256,String signatureSha256,File archive,File signature){
   this.version=version;this.archiveName=archiveName;this.signatureName=signatureName;this.archiveSha256=archiveSha256;this.signatureSha256=signatureSha256;this.archive=archive;this.signature=signature;
  }
 }
 private OfflineSyncPackageCache(){}

 static synchronized Pair store(Context context,OfflineWebRelease.DownloadedFiles files,OfflineWebRelease release) throws IOException {
  if(context==null||files==null||release==null||!VERSION.matcher(release.version).matches()||
    !release.archiveName.equals("SmartMaktab-"+release.version+"-Web.zip")||!release.signatureName.equals("SmartMaktab-"+release.version+"-Web.sig"))throw new IOException("invalid_release");
  File root=new File(context.getFilesDir(),"offline-sync-transfer");
  if(!root.exists()&&!root.mkdirs())throw new IOException("cache_dir");
  if(!root.isDirectory())throw new IOException("cache_dir");
  root.setReadable(false,false);root.setWritable(false,false);root.setExecutable(false,false);
  root.setReadable(true,true);root.setWritable(true,true);root.setExecutable(true,true);
  File staging=new File(root,".stage-"+java.util.UUID.randomUUID());
  if(!staging.mkdir())throw new IOException("cache_stage");
  try{
   String archiveHash=copyAndHash(files.archive,new File(staging,release.archiveName),release.archiveSize,MAX_ARCHIVE_BYTES);
   String signatureHash=copyAndHash(files.signature,new File(staging,release.signatureName),release.signatureSize,MAX_SIGNATURE_BYTES);
   String manifest=release.version+"\n"+release.archiveName+"\n"+release.archiveSize+"\n"+archiveHash+"\n"+release.signatureName+"\n"+release.signatureSize+"\n"+signatureHash+"\n";
   File manifestFile=new File(staging,"ready.txt");
   try(FileOutputStream out=new FileOutputStream(manifestFile)){out.write(manifest.getBytes(java.nio.charset.StandardCharsets.US_ASCII));out.getFD().sync();}
   File destination=new File(root,"v-"+release.version);
   if(destination.exists())deleteOwned(destination);
   if(!staging.renameTo(destination))throw new IOException("cache_publish");
   File markerTemp=new File(root,"ready.tmp"),marker=new File(root,"ready-version.txt");
   try(FileOutputStream out=new FileOutputStream(markerTemp)){out.write((release.version+"\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));out.getFD().sync();}
   if(marker.exists()&&!marker.delete())throw new IOException("cache_marker");
   if(!markerTemp.renameTo(marker))throw new IOException("cache_marker");
   // Keep only this app-owned latest transfer pair; no user-selected external file is touched.
   File[] children=root.listFiles();
   if(children!=null)for(File child:children)if(child.isDirectory()&&!child.equals(destination)&&child.getName().matches("v-(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})"))deleteOwned(child);
   return read(context);
  }catch(IOException|RuntimeException error){deleteOwned(staging);if(error instanceof IOException)throw (IOException)error;throw new IOException("cache_failed",error);}
 }

 static synchronized boolean hasReadyMarker(Context context){
  File marker=new File(new File(context.getFilesDir(),"offline-sync-transfer"),"ready-version.txt");
  return marker.isFile()&&marker.length()>0&&marker.length()<=32;
 }

 static synchronized Pair read(Context context) throws IOException {
  File root=new File(context.getFilesDir(),"offline-sync-transfer"),marker=new File(root,"ready-version.txt");
  if(!root.isDirectory()||!marker.isFile()||marker.length()>32)throw new IOException("not_ready");
  String version=readSmall(marker).trim();if(!VERSION.matcher(version).matches())throw new IOException("invalid_version");
  File dir=new File(root,"v-"+version),manifestFile=new File(dir,"ready.txt");
  String[] lines=readSmall(manifestFile).split("\\n",-1);
  if(lines.length!=8||!lines[0].equals(version))throw new IOException("invalid_manifest");
  String archiveName="SmartMaktab-"+version+"-Web.zip",signatureName="SmartMaktab-"+version+"-Web.sig";
  if(!lines[1].equals(archiveName)||!lines[4].equals(signatureName))throw new IOException("invalid_names");
  long archiveSize=parseSize(lines[2],MAX_ARCHIVE_BYTES),signatureSize=parseSize(lines[5],MAX_SIGNATURE_BYTES);
  if(!HASH.matcher(lines[3]).matches()||!HASH.matcher(lines[6]).matches())throw new IOException("invalid_hash");
  File archive=new File(dir,archiveName),signature=new File(dir,signatureName);
  if(!archive.isFile()||!signature.isFile()||archive.length()!=archiveSize||signature.length()!=signatureSize||
      !lines[3].equals(hash(archive,MAX_ARCHIVE_BYTES))||!lines[6].equals(hash(signature,MAX_SIGNATURE_BYTES)))throw new IOException("cache_corrupt");
  return new Pair(version,archiveName,signatureName,lines[3],lines[6],archive,signature);
 }

 private static long parseSize(String value,long max)throws IOException{try{long size=Long.parseLong(value);if(size<1||size>max)throw new IOException("size");return size;}catch(NumberFormatException error){throw new IOException("size",error);}}
 private static String readSmall(File file)throws IOException{if(!file.isFile()||file.length()<1||file.length()>512)throw new IOException("manifest_size");byte[] b=new byte[(int)file.length()];try(FileInputStream in=new FileInputStream(file)){int at=0;while(at<b.length){int n=in.read(b,at,b.length-at);if(n<1)throw new IOException("manifest_read");at+=n;}}return new String(b,java.nio.charset.StandardCharsets.US_ASCII);}
 private static String copyAndHash(File source,File dest,long expected,long max)throws IOException{
  if(source==null||!source.isFile()||expected<1||expected>max||source.length()!=expected)throw new IOException("source_size");
  MessageDigest digest=digest();long count=0;byte[] buffer=new byte[65536];
  try(BufferedInputStream in=new BufferedInputStream(new FileInputStream(source));BufferedOutputStream out=new BufferedOutputStream(new FileOutputStream(dest,false))){
   for(int n;(n=in.read(buffer))!=-1;){count+=n;if(count>max||count>expected)throw new IOException("copy_limit");out.write(buffer,0,n);digest.update(buffer,0,n);}out.flush();
  }
  if(count!=expected)throw new IOException("copy_incomplete");
  try(FileOutputStream sync=new FileOutputStream(dest,true)){sync.getFD().sync();}
  return hex(digest.digest());
 }
 private static String hash(File file,long max)throws IOException{if(file.length()<1||file.length()>max)throw new IOException("hash_limit");MessageDigest digest=digest();byte[] buffer=new byte[65536];long count=0;try(BufferedInputStream in=new BufferedInputStream(new FileInputStream(file))){for(int n;(n=in.read(buffer))!=-1;){count+=n;if(count>max)throw new IOException("hash_limit");digest.update(buffer,0,n);}}return hex(digest.digest());}
 private static MessageDigest digest()throws IOException{try{return MessageDigest.getInstance("SHA-256");}catch(Exception error){throw new IOException(error);}}
 private static String hex(byte[] bytes){StringBuilder out=new StringBuilder(bytes.length*2);for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();}
 private static void deleteOwned(File file){if(file.isDirectory()){File[] children=file.listFiles();if(children!=null)for(File child:children)deleteOwned(child);}file.delete();}
}
