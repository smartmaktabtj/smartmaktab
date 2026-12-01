package tj.smartmaktab.app;
import org.json.JSONArray;
import org.json.JSONObject;

public final class OfflineWebReleaseTest {
 static JSONObject asset(String name,long size){return new JSONObject().put("state","uploaded").put("name",name).put("size",size);}
 static JSONObject release(String version,long archiveSize,long signatureSize){return new JSONObject().put("tag_name","windows-unsigned-v"+version).put("assets",new JSONArray()
  .put(asset("SmartMaktab-"+version+"-Web.zip",archiveSize)).put(asset("SmartMaktab-"+version+"-Web.sig",signatureSize)).put(asset("SHA256SUMS.txt",300)));}
 static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
 public static void main(String[] args) throws Exception {
  JSONArray list=new JSONArray().put(release("1.2.0",100,200)).put(release("1.10.0",120,190)).put(release("2.0.0",150L*1024*1024+1,100)).put(release("3.0.0",100,4097));
  list.put(release("9.0.0",100,100).put("draft",true));
  OfflineWebRelease chosen=OfflineWebRelease.select("smartmaktabtj/smartmaktab",list);
  check(chosen!=null&&chosen.version.equals("1.10.0"),"Select highest valid version");
  check(chosen.archiveName.equals("SmartMaktab-1.10.0-Web.zip"),"Exact archive name");
  check(chosen.signatureUrl.equals("https://github.com/smartmaktabtj/smartmaktab/releases/download/windows-unsigned-v1.10.0/SmartMaktab-1.10.0-Web.sig"),"Signature URL");
  JSONArray missing=new JSONArray().put(new JSONObject().put("tag_name","windows-unsigned-v4.0.0").put("assets",new JSONArray().put(asset("SmartMaktab-4.0.0-Web.zip",4))));
  check(OfflineWebRelease.select("smartmaktabtj/smartmaktab",missing)==null,"Missing signature rejected");
  JSONObject duplicate=release("4.0.0",20,20);duplicate.optJSONArray("assets").put(asset("SmartMaktab-4.0.0-Web.sig",20));
  check(OfflineWebRelease.select("smartmaktabtj/smartmaktab",new JSONArray().put(duplicate))==null,"Duplicate asset rejected");
  boolean invalid=false;try{OfflineWebRelease.select("evil/../repo",list);}catch(java.io.IOException e){invalid=true;}check(invalid,"Invalid repository rejected");
  byte[] bytes="abc".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
  String hash="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
  OfflineWebRelease.copyAndVerify(new java.io.ByteArrayInputStream(bytes),out,3,hash,0,3,null,null);
  check(java.util.Arrays.equals(bytes,out.toByteArray()),"Valid content copied");
  boolean mismatch=false;try{OfflineWebRelease.copyAndVerify(new java.io.ByteArrayInputStream(bytes),new java.io.ByteArrayOutputStream(),3,"0".repeat(64),0,3,null,null);}catch(java.io.IOException e){mismatch=true;}check(mismatch,"Hash mismatch rejected");
  boolean oversized=false;try{OfflineWebRelease.copyAndVerify(new java.io.ByteArrayInputStream(bytes),new java.io.ByteArrayOutputStream(),2,hash,0,3,null,null);}catch(java.io.IOException e){oversized=true;}check(oversized,"Oversize rejected");
  WindowsRelease.CancelHandle cancel=new WindowsRelease.CancelHandle();cancel.cancel();
  boolean cancelled=false;try{OfflineWebRelease.copyAndVerify(new java.io.ByteArrayInputStream(bytes),new java.io.ByteArrayOutputStream(),3,hash,0,3,null,cancel);}catch(java.io.InterruptedIOException e){cancelled=true;}check(cancelled,"Cancellation respected");
  System.out.println("Offline release selection and integrity tests passed");
 }
}
