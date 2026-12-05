package tj.smartmaktab.app;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.math.BigInteger;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Download-only prototype: Windows must independently verify the package signature. */
final class OfflineWebRelease {
 private static final Pattern TAG=Pattern.compile("windows-(?:unsigned-)?v((0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8}))");
 private static final long MAX_ARCHIVE=150L*1024*1024, MAX_SIGNATURE=4096;
 final String version,archiveName,signatureName,archiveUrl,signatureUrl,checksumUrl;
 final long archiveSize,signatureSize;
 private OfflineWebRelease(String repo,String tag,String version,long archiveSize,long signatureSize){
  this.version=version;this.archiveSize=archiveSize;this.signatureSize=signatureSize;
  archiveName="SmartMaktab-"+version+"-Web.zip";signatureName="SmartMaktab-"+version+"-Web.sig";
  String base="https://github.com/"+repo+"/releases/download/"+tag+"/";
  archiveUrl=base+archiveName;signatureUrl=base+signatureName;checksumUrl=base+"SHA256SUMS.txt";
 }
 static OfflineWebRelease select(String repo,JSONArray releases) throws IOException {
  if(repo==null||!WindowsRelease.REPOSITORY.matcher(repo).matches()||repo.endsWith("/.")||repo.endsWith("/.."))throw new IOException("repository");
  OfflineWebRelease best=null;
  for(int i=0;i<releases.length();i++){
   JSONObject release=releases.optJSONObject(i);if(release==null||release.optBoolean("draft")||release.optBoolean("prerelease"))continue;
   String tag=release.optString("tag_name");Matcher m=TAG.matcher(tag);if(!m.matches())continue;
   String version=m.group(1),archive="SmartMaktab-"+version+"-Web.zip",signature="SmartMaktab-"+version+"-Web.sig";
   JSONArray assets=release.optJSONArray("assets");if(assets==null)continue;
   long a=-1,s=-1;boolean checksums=false,duplicate=false,seenArchive=false,seenSignature=false;
   for(int n=0;n<assets.length();n++){
    JSONObject asset=assets.optJSONObject(n);if(asset==null||!"uploaded".equals(asset.optString("state")))continue;
    String name=asset.optString("name");
    if(archive.equals(name)){if(seenArchive)duplicate=true;seenArchive=true;a=asset.optLong("size",-1);}
    if(signature.equals(name)){if(seenSignature)duplicate=true;seenSignature=true;s=asset.optLong("size",-1);}
    if("SHA256SUMS.txt".equals(name)){if(checksums)duplicate=true;checksums=true;}
   }
   if(duplicate||!checksums||a<1||a>MAX_ARCHIVE||s<1||s>MAX_SIGNATURE)continue;
   if(best==null||compare(version,best.version)>0)best=new OfflineWebRelease(repo,tag,version,a,s);
  }
  return best;
 }
 private static int compare(String a,String b){
  String[] x=a.split("\\."),y=b.split("\\.");
  for(int i=0;i<3;i++){int c=Integer.compare(Integer.parseInt(x[i]),Integer.parseInt(y[i]));if(c!=0)return c;}return 0;
 }
 static OfflineWebRelease find(String repo,WindowsRelease.CancelHandle cancel) throws Exception {
  if(repo==null||!WindowsRelease.REPOSITORY.matcher(repo).matches()||repo.endsWith("/.")||repo.endsWith("/.."))throw new IOException("repository");
  return select(repo,new JSONArray(WindowsRelease.read("https://api.github.com/repos/"+repo+"/releases?per_page=100",true,4*1024*1024,cancel)));
 }
 static final class DownloadedFiles {
  final File archive,signature;
  DownloadedFiles(File archive,File signature){this.archive=archive;this.signature=signature;}
  void delete(){archive.delete();signature.delete();}
 }
 // Creates and owns temporary files; never deletes a caller-selected document.
 DownloadedFiles fetchToCache(File cacheDir,WindowsRelease.ProgressCallback progress,WindowsRelease.CancelHandle cancel) throws Exception {
  File archive=null,signature=null;
  try{
   String checksums=WindowsRelease.read(checksumUrl,false,8192,cancel);
   String archiveHash=WindowsRelease.expectedHash(checksums,archiveName),signatureHash=WindowsRelease.expectedHash(checksums,signatureName);
   archive=File.createTempFile("sm-offline-web-",".part",cacheDir);
   signature=File.createTempFile("sm-offline-sig-",".part",cacheDir);
   download(archiveUrl,archive,archiveSize,archiveHash,0,archiveSize+signatureSize,progress,cancel);
   download(signatureUrl,signature,signatureSize,signatureHash,archiveSize,archiveSize+signatureSize,progress,cancel);
   return new DownloadedFiles(archive,signature);
  }catch(Exception error){if(archive!=null)archive.delete();if(signature!=null)signature.delete();throw error;}
 }
 private static void download(String url,File destination,long expected,String hash,long offset,long total,WindowsRelease.ProgressCallback progress,WindowsRelease.CancelHandle cancel) throws Exception {
  if(cancel!=null&&cancel.isCancelled())throw new InterruptedIOException();
  HttpsURLConnection conn=WindowsRelease.open(url,false,cancel);
  try(InputStream in=conn.getInputStream();OutputStream out=new BufferedOutputStream(new FileOutputStream(destination))){
   copyAndVerify(in,out,expected,hash,offset,total,progress,cancel);
  }finally{if(cancel!=null)cancel.clear(conn);conn.disconnect();}
 }
 static void copyAndVerify(InputStream in,OutputStream out,long expected,String hash,long offset,long total,WindowsRelease.ProgressCallback progress,WindowsRelease.CancelHandle cancel) throws Exception {
  MessageDigest digest=MessageDigest.getInstance("SHA-256");long count=0,deadline=System.nanoTime()+java.util.concurrent.TimeUnit.MINUTES.toNanos(30);
  byte[] buffer=new byte[65536];int n;
  if(cancel!=null&&cancel.isCancelled())throw new InterruptedIOException();
  while((n=in.read(buffer))!=-1){
   if((cancel!=null&&cancel.isCancelled())||Thread.currentThread().isInterrupted()||System.nanoTime()-deadline>=0)throw new InterruptedIOException();
   count+=n;if(count>expected)throw new IOException("download limit");out.write(buffer,0,n);digest.update(buffer,0,n);
   if(progress!=null)progress.onProgress(offset+count,total);
  }
  String actual=String.format(Locale.ROOT,"%064x",new BigInteger(1,digest.digest()));
  if(count!=expected||!actual.equals(hash))throw new IOException("download integrity");
 }

}
