package tj.smartmaktab.app;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.*;
import android.print.*;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.TypedValue;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class MainActivity extends Activity {
 private static final String LIVE_HOST="smartmaktabtj.github.io", LIVE_ORIGIN="https://"+LIVE_HOST, LIVE_HOME=LIVE_ORIGIN+"/smartmaktab/", LIVE_MANIFEST=LIVE_HOME+"manifest.webmanifest", SUPABASE_HOST="waorfkkavzzpbrsvjjln.supabase.co";
 private static final long LIMIT=150L*1024*1024;
 private static final int PHONE_TRANSFER_PICK=39, SAVE_OFFLINE_TREE=40;
 private static final int PICK=30, SAVE=31, OPEN=32, SHARE=33, MEDIA=34, SAVE_WINDOWS=35, SAVE_OFFLINE_ZIP=36, SAVE_OFFLINE_SIG=37, SAVE_PHONE_ANSWER=38;
 private static final long MAX_TRANSFER_FILE=12L*1024L*1024L;
 private static final java.util.regex.Pattern TRANSFER_NAME=java.util.regex.Pattern.compile("smartmaktab-[a-z0-9-]{1,80}-[0-9]{4}-[0-9]{2}-[0-9]{2}-[A-Za-z0-9_-]{1,32}(?:[ _]?\\([0-9]{1,3}\\)|_[0-9]{1,3})?\\.smphone(?:[ _]?\\([0-9]{1,3}\\)|_[0-9]{1,3})?\\.json");
 private WebView view;private FrameLayout contentRoot;private ValueCallback<Uri[]> picker;private PermissionRequest media;private String[] mediaResources;
 private File draft;private OutputStream draftOut;private long written,expected;private String fileName,fileMime;private JavaScriptReplyProxy finalReply;
 private File windowsFile;private boolean windowsBusy;
 private OfflineWebRelease offlineRelease;private OfflineWebRelease.DownloadedFiles offlineFiles;private boolean offlineBusy,offlineRetainForSync;
 private TransferDialog activeDownloadBanner;
 private final ReleaseDownloadService.Listener downloadListener = this::onDownloadServiceSnapshot;
 private SmartMaktabDb smartDb;
 private interface UriReader{void result(Uri uri,Exception error);}
 private UriReader pendingTransferRead;
 private File pendingAnswerFile;private String pendingAnswerName;
 private volatile boolean trustedOrigin = true;
 private volatile WebAssetRouting webRouting;
 private ConnectivityManager.NetworkCallback networkCallback;
 private final Handler uiHandler = new Handler(Looper.getMainLooper());
 private volatile boolean activityResumed = false;
 private final Runnable scheduledProbeTask = this::runLiveReachabilityProbe;
 private final Runnable deferredReloadCheckTask = this::checkDeferredReloadToLive;
 private volatile Map<String,BundledAsset> bundledWebManifest = null;
 private volatile String pendingSharedReceiptJson = null;
 private long lastBackPressMs = 0L;

 private static final class BundledAsset {
  final int size; final String sha256;
  BundledAsset(int size, String sha256){this.size=size;this.sha256=sha256;}
 }

 private boolean hasNetwork(){
  try{
   ConnectivityManager cm=getSystemService(ConnectivityManager.class);
   if(cm==null)return true;
   Network active=cm.getActiveNetwork();
   if(active==null)return false;
   NetworkCapabilities caps=cm.getNetworkCapabilities(active);
   return caps!=null&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
  }catch(Exception ignored){return true;}
 }

 private void registerConnectivityCallback(){
  try{
   ConnectivityManager cm=getSystemService(ConnectivityManager.class);
   if(cm==null||networkCallback!=null)return;
   networkCallback=new ConnectivityManager.NetworkCallback(){
    @Override public void onAvailable(Network network){
     uiHandler.post(()->handleConnectivityUpdate(hasNetwork()));
    }
    @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps){
     boolean ok=caps!=null&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
     uiHandler.post(()->handleConnectivityUpdate(ok));
    }
    @Override public void onLost(Network network){
     uiHandler.post(()->handleConnectivityUpdate(hasNetwork()));
    }
   };
   cm.registerDefaultNetworkCallback(networkCallback);
  }catch(Exception ignored){}
 }

 private void unregisterConnectivityCallback(){
  if(networkCallback==null)return;
  try{
   ConnectivityManager cm=getSystemService(ConnectivityManager.class);
   if(cm!=null)cm.unregisterNetworkCallback(networkCallback);
  }catch(Exception ignored){}
  networkCallback=null;
 }

 private void handleConnectivityUpdate(boolean hasInternetCapability){
  if(isDestroyed()||isFinishing()||webRouting==null)return;
  uiHandler.removeCallbacks(scheduledProbeTask);
  uiHandler.removeCallbacks(deferredReloadCheckTask);
  boolean shouldProbe=webRouting.onNetworkStateChanged(hasInternetCapability);
  if(shouldProbe){
   runLiveReachabilityProbe();
  }
 }

 private void scheduleReachabilityRetry(){
  if(isDestroyed()||isFinishing()||!activityResumed||webRouting==null)return;
  if(!hasNetwork())return;
  uiHandler.removeCallbacks(scheduledProbeTask);
  uiHandler.postDelayed(scheduledProbeTask, webRouting.nextRetryDelayMs());
 }

 private void runLiveReachabilityProbe(){
  uiHandler.removeCallbacks(scheduledProbeTask);
  if(isDestroyed()||isFinishing()||webRouting==null)return;
  boolean net=hasNetwork();
  if(!net){
   webRouting.onNetworkStateChanged(false);
   return;
  }
  if(!webRouting.isNetworkReported()){
   webRouting.onNetworkStateChanged(true);
  }
  if(!webRouting.shouldProbeLiveOrigin())return;
  final int epoch=webRouting.beginReachabilityProbe();
  if(epoch<=0)return;
  new Thread(()->{
   final boolean reachable=WebAssetRouting.probeLiveManifest(LIVE_MANIFEST,4000);
   uiHandler.post(()->{
    if(isDestroyed()||isFinishing()||view==null||webRouting==null)return;
    if(!reachable){
     WebAssetRouting.TransitionDecision decision=webRouting.onProbeCompleted(epoch,false,false);
     if(decision==WebAssetRouting.TransitionDecision.STAY_OFFLINE_RETRY_LATER){
      scheduleReachabilityRetry();
     }
     return;
    }
    view.evaluateJavascript(WebAssetRouting.SAFE_TO_RELOAD_JS,raw->{
     if(isDestroyed()||isFinishing()||view==null||webRouting==null)return;
     boolean safeNow=!windowsBusy&&!offlineBusy&&picker==null&&WebAssetRouting.parseSafeToReloadJsResult(raw);
     WebAssetRouting.TransitionDecision decision=webRouting.onProbeCompleted(epoch,true,safeNow);
     view.evaluateJavascript("window.dispatchEvent(new CustomEvent('sm:android-online-available'))",null);
     if(decision==WebAssetRouting.TransitionDecision.RELOAD_TO_LIVE_NOW){
      reloadCurrentRouteInLiveMode();
     }else if(decision==WebAssetRouting.TransitionDecision.DEFER_UNTIL_NEXT_NAVIGATION&&activityResumed){
      uiHandler.removeCallbacks(deferredReloadCheckTask);
      uiHandler.postDelayed(deferredReloadCheckTask,15000L);
     }
    });
   });
  },"smartmaktab-live-probe").start();
 }

 private void checkDeferredReloadToLive(){
  uiHandler.removeCallbacks(deferredReloadCheckTask);
  if(isDestroyed()||isFinishing()||!activityResumed||view==null||webRouting==null)return;
  if(webRouting.desiredSource()!=WebAssetRouting.Source.LIVE||webRouting.activePageSource()!=WebAssetRouting.Source.BUNDLED)return;
  if(!hasNetwork()){
   webRouting.onNetworkStateChanged(false);
   return;
  }
  view.evaluateJavascript(WebAssetRouting.SAFE_TO_RELOAD_JS,raw->{
   if(isDestroyed()||isFinishing()||view==null||webRouting==null)return;
   if(webRouting.desiredSource()!=WebAssetRouting.Source.LIVE||webRouting.activePageSource()!=WebAssetRouting.Source.BUNDLED)return;
   boolean safeNow=!windowsBusy&&!offlineBusy&&picker==null&&WebAssetRouting.parseSafeToReloadJsResult(raw);
   if(safeNow){
    reloadCurrentRouteInLiveMode();
   }else if(activityResumed){
    uiHandler.postDelayed(deferredReloadCheckTask,15000L);
   }
  });
 }

 private void reloadCurrentRouteInLiveMode(){
  if(view==null||webRouting==null)return;
  String currentUrl=view.getUrl();
  String target=(currentUrl!=null&&own(Uri.parse(currentUrl)))?currentUrl:LIVE_HOME;
  webRouting.prepareMainFrameNavigation();
  view.loadUrl(target);
 }

 private Map<String,BundledAsset> loadBundledWebManifest(){
  Map<String,BundledAsset> current=bundledWebManifest;
  if(current!=null)return current;
  synchronized(this){
   if(bundledWebManifest!=null)return bundledWebManifest;
   Map<String,BundledAsset> loaded=new HashMap<>();
   try(InputStream in=getAssets().open("web-manifest.json")){
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    byte[] buf=new byte[16384];int total=0;
    for(int n;(n=in.read(buf))!=-1;){total+=n;if(total>2*1024*1024)throw new IOException("manifest_limit");out.write(buf,0,n);}
    JSONObject root=new JSONObject(out.toString("UTF-8"));
    if("smartmaktab-android-web-v1".equals(root.optString("format",""))){
     JSONObject files=root.optJSONObject("files");
     if(files!=null){
      Iterator<String> keys=files.keys();
      while(keys.hasNext()){
       String path=keys.next();
       JSONObject entry=files.optJSONObject(path);
       if(entry==null)continue;
       int size=entry.optInt("size",-1);
       String sha=entry.optString("sha256","");
       if(size>=0&&sha.matches("[0-9a-f]{64}"))loaded.put(path,new BundledAsset(size,sha));
      }
     }
    }
   }catch(Exception ignored){}
   bundledWebManifest=Collections.unmodifiableMap(loaded);
   return bundledWebManifest;
  }
 }

 private boolean hasBundledWeb(){
  return loadBundledWebManifest().containsKey("index.html");
 }

 private static String assetMime(String path){
  String lower=path.toLowerCase(Locale.ROOT);
  if(lower.endsWith(".html"))return "text/html";
  if(lower.endsWith(".mjs")||lower.endsWith(".js"))return "text/javascript";
  if(lower.endsWith(".css"))return "text/css";
  if(lower.endsWith(".json"))return "application/json";
  if(lower.endsWith(".webmanifest"))return "application/manifest+json";
  if(lower.endsWith(".svg"))return "image/svg+xml";
  if(lower.endsWith(".png"))return "image/png";
  if(lower.endsWith(".jpg")||lower.endsWith(".jpeg"))return "image/jpeg";
  if(lower.endsWith(".ico"))return "image/x-icon";
  if(lower.endsWith(".ttf"))return "font/ttf";
  if(lower.endsWith(".mp3"))return "audio/mpeg";
  if(lower.endsWith(".ogg"))return "audio/ogg";
  return "application/octet-stream";
 }

 private static String assetCharset(String mime){
  return (mime.startsWith("text/")||"application/json".equals(mime)||"application/manifest+json".equals(mime)||"image/svg+xml".equals(mime))?"UTF-8":null;
 }

 private WebResourceResponse serveBundledWebAsset(Uri u){
  if(u==null)return missing();
  String rawPath=u.getPath();
  if(rawPath==null)return missing();
  String rel;
  if("/smartmaktab".equals(rawPath)||"/smartmaktab/".equals(rawPath))rel="index.html";
  else if(rawPath.startsWith("/smartmaktab/"))rel=rawPath.substring("/smartmaktab/".length());
  else return missing();
  if(rel.endsWith("/"))rel=rel+"index.html";
  if(rel.isEmpty()||rel.contains("..")||rel.contains("\\")||rel.startsWith("/"))return missing();
  BundledAsset expectedAsset=loadBundledWebManifest().get(rel);
  if(expectedAsset==null)return missing();
  try(InputStream in=getAssets().open("web/"+rel)){
   ByteArrayOutputStream out=new ByteArrayOutputStream(Math.max(256,Math.min(expectedAsset.size,65536)));
   MessageDigest digest=MessageDigest.getInstance("SHA-256");
   byte[] buf=new byte[16384];int total=0;
   for(int n;(n=in.read(buf))!=-1;){
    total+=n;
    if(total>expectedAsset.size)return missing();
    digest.update(buf,0,n);
    out.write(buf,0,n);
   }
   if(total!=expectedAsset.size)return missing();
   byte[] hashBytes=digest.digest();
   StringBuilder hex=new StringBuilder(64);
   for(byte b:hashBytes)hex.append(String.format(Locale.US,"%02x",b&0xff));
   if(!expectedAsset.sha256.equals(hex.toString()))return missing();
   String mime=assetMime(rel);
   Map<String,String> headers=new HashMap<>();
   headers.put("Cache-Control","no-store");
   headers.put("Access-Control-Allow-Origin",LIVE_ORIGIN);
   headers.put("X-SmartMaktab-Source","bundled-verified");
   return new WebResourceResponse(mime,assetCharset(mime),200,"OK",headers,new ByteArrayInputStream(out.toByteArray()));
  }catch(Exception ignored){
   return missing();
  }
 }

 private boolean own(Uri u){
  if(u==null||!"https".equals(u.getScheme())||!LIVE_HOST.equals(u.getHost()))return false;
  if(u.getPort()!=-1&&u.getPort()!=443)return false;
  if(u.getUserInfo()!=null)return false;
  String p=u.getPath();
  return p!=null&&(p.equals("/smartmaktab")||p.startsWith("/smartmaktab/"));
 }
 private boolean ownOrigin(Uri u){
  return u!=null&&"https".equals(u.getScheme())&&LIVE_HOST.equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443)&&u.getUserInfo()==null;
 }
 private boolean book(Uri u){return u!=null&&"https".equals(u.getScheme())&&"raw.githubusercontent.com".equals(u.getHost())&&u.getPath()!=null&&u.getPath().startsWith("/sharipovip/books/");}
 private boolean cloud(Uri u){return u!=null&&"https".equals(u.getScheme())&&SUPABASE_HOST.equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443)&&u.getUserInfo()==null;}
 private boolean kitobOrNews(Uri u){
  if(u==null||!"https".equals(u.getScheme()))return false;
  String h=u.getHost();if(h==null)return false;h=h.toLowerCase(Locale.ROOT);
  if("raw.githubusercontent.com".equals(h)||"sharipovip.github.io".equals(h)||"cdn.jsdelivr.net".equals(h)||"fastly.jsdelivr.net".equals(h)||"api.github.com".equals(h))return true;
  if("controlpanel.president.tj".equals(h)||h.endsWith(".staticflickr.com")||"wsrv.nl".equals(h)||"api.open-meteo.com".equals(h))return true;
  return h.equals("president.tj")||h.endsWith(".president.tj")||h.equals("khovar.tj")||h.endsWith(".khovar.tj")
   ||h.equals("maorif.tj")||h.endsWith(".maorif.tj")||h.equals("kmt.tj")||h.endsWith(".kmt.tj")
   ||h.equals("mmk.tj")||h.endsWith(".mmk.tj")||h.equals("ntc.tj")||h.endsWith(".ntc.tj")
   ||h.equals("mfa.tj")||h.endsWith(".mfa.tj")||h.equals("nlt.tj")||h.endsWith(".nlt.tj")
   ||h.equals("dushanbe.tj")||h.endsWith(".dushanbe.tj")||h.equals("khatlon.tj")||h.endsWith(".khatlon.tj")
   ||h.equals("sugd.tj")||h.endsWith(".sugd.tj")||h.equals("vfarhang.tj")||h.endsWith(".vfarhang.tj");
 }

 @Override public void onCreate(Bundle saved){
  super.onCreate(saved);
  getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
  if(Build.VERSION.SDK_INT>=26)getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("smartmaktab_updates","SmartMaktab",NotificationManager.IMPORTANCE_DEFAULT));
  smartDb=new SmartMaktabDb(this);
  FrameLayout holder=new FrameLayout(this);contentRoot=holder;holder.setBackgroundColor(Color.rgb(16,40,33));view=new WebView(this);holder.addView(view,new FrameLayout.LayoutParams(-1,-1));setContentView(holder);
  holder.setOnApplyWindowInsetsListener((v,insets)->{if(Build.VERSION.SDK_INT>=30){android.graphics.Insets areas=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(areas.left,areas.top,areas.right,areas.bottom);}return insets;});
  WebSettings settings=view.getSettings();
  settings.setJavaScriptEnabled(true);
  settings.setDomStorageEnabled(true);
  settings.setAllowFileAccess(false);
  settings.setAllowContentAccess(true);
  settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  settings.setMediaPlaybackRequiresUserGesture(true);
  settings.setJavaScriptCanOpenWindowsAutomatically(false);
  settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
  view.clearCache(true);
  WebView.setWebContentsDebuggingEnabled(false);

  webRouting=new WebAssetRouting(hasBundledWeb(),hasNetwork());
  registerConnectivityCallback();

  view.setWebViewClient(new WebViewClient(){
   @Override public void onPageStarted(WebView w,String url,Bitmap favicon){trustedOrigin=url!=null&&own(Uri.parse(url));}
   @Override public void onPageFinished(WebView w,String url){
    if(webRouting!=null)webRouting.onMainFrameFinished(url,url!=null&&own(Uri.parse(url)));
    if(w!=null&&url!=null&&url.contains("/cabinets/")){
     w.clearHistory();
    }
   }
   @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
    Uri u=r.getUrl();
    if(own(u)){
     WebAssetRouting.InterceptAction action=webRouting.onInterceptRequest(r.isForMainFrame(),true,false);
     return action==WebAssetRouting.InterceptAction.SERVE_BUNDLED?serveBundledWebAsset(u):null;
    }
    if(r.isForMainFrame())return missing();
    WebAssetRouting.InterceptAction ext=webRouting.onInterceptRequest(false,false,book(u)||cloud(u)||kitobOrNews(u));
    return ext==WebAssetRouting.InterceptAction.USE_NETWORK?null:missing();
   }
   @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){Uri u=r.getUrl();if(own(u))return false;if(!r.isForMainFrame()&&(book(u)||kitobOrNews(u)))return false;if(r.isForMainFrame()&&r.hasGesture()&&book(u)){try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(ActivityNotFoundException ignored){}}return true;}
   @Override public void onReceivedHttpError(WebView w,WebResourceRequest r,WebResourceResponse err){
    if(r==null||!r.isForMainFrame()||err==null||isDestroyed()||isFinishing())return;
    int code=err.getStatusCode();
    if(code>=500&&webRouting!=null&&webRouting.onMainFrameFailure(r.getUrl().toString(),own(r.getUrl()))){
     w.loadUrl(r.getUrl().toString());
     scheduleReachabilityRetry();
     return;
    }
    if(code==404){
     if(smartDb!=null)smartDb.clearResumeRoute();
     w.loadUrl(LIVE_HOME);
    }
   }
   @Override public void onReceivedError(WebView w,WebResourceRequest r,WebResourceError err){
    if(r==null||!r.isForMainFrame()||isDestroyed()||isFinishing())return;
    if(err!=null&&err.getErrorCode()==ERROR_UNKNOWN)return;
    if(webRouting!=null&&webRouting.onMainFrameFailure(r.getUrl().toString(),own(r.getUrl()))){
     w.loadUrl(r.getUrl().toString());
     scheduleReachabilityRetry();
     return;
    }
    new AlertDialog.Builder(MainActivity.this)
     .setTitle("Пайвасти интернет нест")
     .setMessage("Барои кушодани SmartMaktab пайвасти интернетро санҷед.")
     .setPositiveButton("Боз кӯшиш кардан",(d,which)->{
      if(webRouting!=null){
       webRouting.onNetworkStateChanged(hasNetwork());
       webRouting.prepareMainFrameNavigation();
      }
      w.loadUrl(LIVE_HOME);
     })
     .setNegativeButton("Пӯшидан",(d,which)->finish())
     .show();
   }
  });
  view.setWebChromeClient(new WebChromeClient(){
   @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams params){
    if(!own(Uri.parse(w.getUrl()))||picker!=null)return false;
    picker=cb;try{Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");if(params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE)i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);startActivityForResult(i,PICK);return true;}catch(ActivityNotFoundException ex){picker=null;return false;}
   }
   @Override public void onPermissionRequest(PermissionRequest req){
    if(!ownOrigin(req.getOrigin())||!own(Uri.parse(view.getUrl()))||media!=null){req.deny();return;}
    ArrayList<String> permissions=new ArrayList<>();for(String resource:req.getResources()){
     String permission;if(PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource))permission=Manifest.permission.RECORD_AUDIO;else if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource))permission=Manifest.permission.CAMERA;else{req.deny();return;}
     if(checkSelfPermission(permission)!=PackageManager.PERMISSION_GRANTED)permissions.add(permission);
    }
    if(permissions.isEmpty()){req.grant(req.getResources());return;}
    media=req;mediaResources=req.getResources();requestPermissions(permissions.toArray(new String[0]),MEDIA);
   }
   @Override public void onPermissionRequestCanceled(PermissionRequest req){if(media==req){media=null;mediaResources=null;}}
  });
  view.addJavascriptInterface(new SqliteBridge(),"SmartMaktabSqlite");
  view.addJavascriptInterface(new NativeDocumentBridge(),"SmartMaktabNative");
  view.addJavascriptInterface(new PhoneTransferBridge(),"SmartMaktabPhoneTransfer");
  if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))WebViewCompat.addWebMessageListener(view,"SmartMaktabAndroid",Collections.singleton(LIVE_ORIGIN),(w,msg,origin,main,reply)->{
   if(!main||!ownOrigin(origin)||!own(Uri.parse(w.getUrl())))return; handle(msg.getData(),reply);
  });
  String resumeRoute=smartDb.getResumeRoute();
  handleIncomingShareIntent(getIntent(), true);
  view.loadUrl(LIVE_HOME+(resumeRoute!=null?resumeRoute:""));
  requestInitialPermissions();
 }

 @Override protected void onNewIntent(Intent intent){
  super.onNewIntent(intent);
  setIntent(intent);
  handleIncomingShareIntent(intent, true);
 }

 private void handleIncomingShareIntent(Intent intent, boolean notifyWebView){
  if(intent==null||!Intent.ACTION_SEND.equals(intent.getAction()))return;
  Uri stream=intent.getParcelableExtra(Intent.EXTRA_STREAM);
  if(stream==null&&intent.getClipData()!=null&&intent.getClipData().getItemCount()>0){
   stream=intent.getClipData().getItemAt(0).getUri();
  }
  if(stream==null)return;
  final Uri targetUri=stream;
  final String fallbackMime=intent.getType()!=null?intent.getType():"image/jpeg";
  new Thread(()->{
   try(InputStream in=getContentResolver().openInputStream(targetUri)){
    if(in==null)return;
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    byte[] buf=new byte[16384];
    long total=0;
    for(int n;(n=in.read(buf))!=-1;){
     total+=n;
     if(total>8L*1024*1024)return;
     out.write(buf,0,n);
    }
    String mime=getContentResolver().getType(targetUri);
    if(mime==null||mime.isEmpty())mime=fallbackMime;
    String ext="application/pdf".equalsIgnoreCase(mime)?".pdf":".jpg";
    String b64=Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
    JSONObject obj=new JSONObject();
    obj.put("name","bank-receipt"+ext);
    obj.put("mimeType",mime);
    obj.put("dataUrl","data:"+mime+";base64,"+b64);
    pendingSharedReceiptJson=obj.toString();
    if(notifyWebView){
     runOnUiThread(()->{
      if(!isDestroyed()&&view!=null){
       view.evaluateJavascript("window.dispatchEvent(new CustomEvent('sm:shared-receipt-arrived'))",null);
      }
     });
    }
   }catch(Exception ignored){}
  },"smartmaktab-share-receipt").start();
 }

 private final class NativeDocumentBridge {
  private WebView activePrintWebView;
  @JavascriptInterface public boolean isAndroidApp(){return true;}
  @JavascriptInterface public boolean hasPendingSharedReceipt(){return trustedOrigin&&pendingSharedReceiptJson!=null;}
  @JavascriptInterface public String consumeSharedReceipt(){
   if(!trustedOrigin)return "";
   String val=pendingSharedReceiptJson;
   pendingSharedReceiptJson=null;
   return val!=null?val:"";
  }
  @JavascriptInterface public void printProtected(String payloadJson){
   if(!trustedOrigin||isDestroyed()||isFinishing())return;
   runOnUiThread(()->{
    try{
     JSONObject obj=new JSONObject(payloadJson);
     String title=obj.optString("title","SmartMaktab");
     String html=obj.optString("html","<p></p>").replaceAll("(?is)<\\s*script[^>]*>.*?<\\s*/\\s*script\\s*>","");
     String orient="landscape".equalsIgnoreCase(obj.optString("pageOrientation","portrait"))?"landscape":"portrait";
     JSONObject m=obj.optJSONObject("pageMarginsMm");
     int top=m!=null?Math.max(0,Math.min(50,m.optInt("top",20))):20;
     int right=m!=null?Math.max(0,Math.min(50,m.optInt("right",15))):15;
     int bottom=m!=null?Math.max(0,Math.min(50,m.optInt("bottom",20))):20;
     int left=m!=null?Math.max(0,Math.min(50,m.optInt("left",30))):30;
     String doc="<!doctype html><html><head><meta charset='utf-8'><style>@page{size:A4 "+orient+";margin:0mm;}body{margin:0;padding:"+top+"mm "+right+"mm "+bottom+"mm "+left+"mm;font-family:serif;font-size:14pt;line-height:1.35;color:#111;}table{width:100%;border-collapse:collapse;}td,th{border:1px solid #334155;padding:4pt 6pt;}img.sm-pdf-page-img{display:block;width:100%;height:auto;page-break-after:always;break-after:page;}img.sm-pdf-page-img:last-child{page-break-after:auto;break-after:auto;}hr.sm-page-break{border:0;height:0;page-break-before:always;break-before:page;}</style></head><body>"+html+"</body></html>";
     WebView pw=new WebView(MainActivity.this);
     pw.getSettings().setJavaScriptEnabled(false);
     pw.setWebViewClient(new WebViewClient(){
      @Override public void onPageFinished(WebView w,String url){
       PrintManager pm=(PrintManager)getSystemService(Context.PRINT_SERVICE);
       if(pm!=null){
        PrintAttributes.Builder pb=new PrintAttributes.Builder().setMediaSize("landscape".equals(orient)?PrintAttributes.MediaSize.ISO_A4.asLandscape():PrintAttributes.MediaSize.ISO_A4);
        pm.print(title,w.createPrintDocumentAdapter(title),pb.build());
       }
      }
     });
     activePrintWebView=pw;
     pw.loadDataWithBaseURL(null,doc,"text/html","UTF-8",null);
    }catch(Exception ignored){
     windowsToast("Хато ҳангоми чопи ҳуҷҷат");
    }
   });
  }
 }

 /**
  * The phone half of the PC → phone transfer, exposed to the screen in shared/phone-transfer-ui.mjs.
  *
  * Only the trusted origin may call it, and every call reports what really happened: a file that
  * was refused says why and changes nothing; an accepted file says how many documents were
  * queued; a send reports the server's answer, never its own opinion.
  */
 private final class PhoneTransferBridge {
  private final java.util.Map<String,Integer> wrongCodeAttempts=new java.util.concurrent.ConcurrentHashMap<>();
  private boolean allowed(){return trustedOrigin&&smartDb!=null&&!isDestroyed()&&!isFinishing();}

  @JavascriptInterface public boolean available(){return allowed();}

  @JavascriptInterface public String pendingStatus(String accountJson){
   if(!allowed())return "{\"ok\":false,\"reason\":\"not_trusted\",\"pending\":0}";
   try{
    JSONObject account=new JSONObject(accountJson);
    String userId=account.getString("userId"),orgId=account.getString("organizationId"),cabinetId=account.getString("cabinetId");
    int pendingCount=PcPhoneTransfer.pending(smartDb,userId,orgId,cabinetId).length();
    String transferId=PcPhoneTransfer.latestTransferId(smartDb,userId,orgId,cabinetId);
    JSONObject out=new JSONObject().put("ok",true).put("pending",pendingCount).put("transferId",transferId);
    if(!transferId.isEmpty()){
     JSONObject full=PcPhoneTransfer.answer(smartDb,userId,orgId,cabinetId,transferId);
     JSONArray fullAccepted=full.optJSONArray("accepted"),fullRefused=full.optJSONArray("refused");
     if((fullAccepted!=null&&fullAccepted.length()>0)||(fullRefused!=null&&fullRefused.length()>0)){
      out.put("answer",PcPhoneTransfer.answerFile(fullAccepted,fullRefused,userId,orgId,cabinetId,transferId,System.currentTimeMillis()));
     }
    }
    return out.toString();
   }catch(Exception error){return "{\"ok\":false,\"reason\":\"error\",\"pending\":0}";}
  }

  /** Reads the chosen file and returns its text, or "" when the person cancelled. */
  @JavascriptInterface public String pickTransferFile(){
   if(!allowed())return "";
   final String[] result=new String[1];
   final java.util.concurrent.CountDownLatch latch=new java.util.concurrent.CountDownLatch(1);
   runOnUiThread(()->{
    try{
     Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
     pendingTransferRead=(uri,error)->{
      if(uri==null){result[0]="";latch.countDown();return;}
      new Thread(()->{
       try{result[0]=readTransferText(uri);}catch(Exception ignored){result[0]="";}
       latch.countDown();
      }).start();
     };
     startActivityForResult(intent,PHONE_TRANSFER_PICK);
    }catch(Exception error){result[0]="";latch.countDown();}
   });
   try{latch.await(120,TimeUnit.SECONDS);}catch(InterruptedException ignored){Thread.currentThread().interrupt();}
   return result[0]==null?"":result[0];
  }

  /** Opens the file, checks the account and queues the documents. Nothing is sent here. */
  @JavascriptInterface public String acceptTransferFile(String raw,String code,String accountJson){
   if(!allowed())return "{\"ok\":false,\"reason\":\"not_trusted\"}";
   if(raw==null||raw.length()>MAX_TRANSFER_FILE)return "{\"ok\":false,\"reason\":\"too_large\"}";
   try{
    String headerTransferId="";
    try{
     JSONObject parsed=new JSONObject(raw);
     JSONObject hdr=parsed.optJSONObject("header");
     if(hdr!=null)headerTransferId=hdr.optString("transferId","");
    }catch(Exception ignored){}
    if(!headerTransferId.isEmpty()){
     Integer prior=wrongCodeAttempts.get(headerTransferId);
     if(prior!=null&&prior>=5)return "{\"ok\":false,\"reason\":\"too_many_attempts\"}";
    }
    JSONObject account=new JSONObject(accountJson);
    String userId=account.getString("userId"),orgId=account.getString("organizationId"),cabinetId=account.getString("cabinetId");
    PcPhoneTransfer.Acceptance accepted=PcPhoneTransfer.open(raw.getBytes(StandardCharsets.UTF_8),code,userId,orgId,cabinetId);
    if(!accepted.ok&&"cannot_open".equals(accepted.reason)&&!headerTransferId.isEmpty()){
     Integer prior=wrongCodeAttempts.get(headerTransferId);
     wrongCodeAttempts.put(headerTransferId,(prior==null?0:prior)+1);
    }
    if(accepted.ok&&!headerTransferId.isEmpty())wrongCodeAttempts.remove(headerTransferId);
    JSONObject result=PcPhoneTransfer.enqueue(smartDb,accepted,userId,orgId,cabinetId);
    // The screen needs the transfer id to name the answer file; it comes from the file's header,
    // which is readable on purpose, and it is only a label here.
    if(accepted.ok&&accepted.transfer!=null)result.put("transferId",accepted.transfer.optString("transferId",""));
    return result.toString();
   }catch(Exception error){return "{\"ok\":false,\"reason\":\"error\"}";}
  }

  /** Sends what is waiting through sync_local_document_push, and reports the server's answers. */
  @JavascriptInterface public String sendPending(String accountJson,String configJson){
   if(!allowed())return "{\"ok\":false,\"reason\":\"not_trusted\",\"sent\":0}";
   try{
    JSONObject account=new JSONObject(accountJson);
    JSONObject config=new JSONObject(configJson==null||configJson.isEmpty()?"{}":configJson);
    String userId=account.getString("userId"),orgId=account.getString("organizationId"),cabinetId=account.getString("cabinetId");
    String url=config.optString("url",""),key=config.optString("publishableKey",""),token=config.optString("accessToken","");
    PcPhoneTransfer.Transport transport=new PcPhoneTransfer.HttpsTransport(url,key,token);
    JSONObject sent=PcPhoneTransfer.sendPending(smartDb,transport,userId,orgId,cabinetId,25);
    String transferId=sent.optString("transferId","");
    if(transferId.isEmpty())transferId=PcPhoneTransfer.latestTransferId(smartDb,userId,orgId,cabinetId);
    if(!transferId.isEmpty()){
     sent.put("transferId",transferId);
     JSONObject full=PcPhoneTransfer.answer(smartDb,userId,orgId,cabinetId,transferId);
     JSONArray fullAccepted=full.optJSONArray("accepted"),fullRefused=full.optJSONArray("refused");
     if((fullAccepted!=null&&fullAccepted.length()>0)||(fullRefused!=null&&fullRefused.length()>0)){
      JSONObject answer=PcPhoneTransfer.answerFile(fullAccepted,fullRefused,userId,orgId,cabinetId,transferId,System.currentTimeMillis());
      sent.put("answer",answer);
     }
    }
    return sent.toString();
   }catch(Exception error){return "{\"ok\":false,\"reason\":\"error\",\"sent\":0}";}
  }

  /**
   * Sends one already-encrypted document snapshot over the USB-tether private network and waits
   * for the PC's encrypted merged snapshot. Plaintext documents and the one-time code never
   * enter this Java bridge or the socket.
   */
  @JavascriptInterface public String exchangeDirectDocSync(String host,int port,String encryptedEnvelope){
   if(!allowed())return "{\"ok\":false,\"reason\":\"not_trusted\"}";
   try{return UsbTetherDocSync.exchange(host,port,encryptedEnvelope);}
   catch(IllegalArgumentException error){return "{\"ok\":false,\"reason\":\"invalid_endpoint_or_size\"}";}
   catch(Exception error){return "{\"ok\":false,\"reason\":\"connection_failed\"}";}
  }

  @JavascriptInterface public boolean hasOfflinePackageForSync(){
   if(!allowed())return false;
   return OfflineSyncPackageCache.hasReadyMarker(MainActivity.this);
  }

  @JavascriptInterface public String exchangeDirectSyncBundle(String host,int port,String encryptedEnvelope,String accessCode){
   if(!allowed())return "{\"ok\":false,\"reason\":\"not_trusted\"}";
   try{
    OfflineSyncPackageCache.Pair pair=OfflineSyncPackageCache.read(MainActivity.this);
    java.util.concurrent.atomic.AtomicLong lastUiUpdate=new java.util.concurrent.atomic.AtomicLong(0L);
    return UsbTetherDocSync.exchangeBundle(host,port,encryptedEnvelope,accessCode,pair,(sent,total)->{
     long now=android.os.SystemClock.elapsedRealtime(),previous=lastUiUpdate.get();
     if(sent<total&&now-previous<250L||!lastUiUpdate.compareAndSet(previous,now))return;
     int percent=total>0?(int)Math.min(100L,(sent*100L)/total):0;
     runOnUiThread(()->publishDirectSyncProgressToWeb("running",percent,sent,total));
    });
   }catch(IllegalArgumentException error){return "{\"ok\":false,\"reason\":\"invalid_bundle\"}";}
   catch(Exception error){return "{\"ok\":false,\"reason\":\"connection_failed\"}";}
  }

  /** Saves the answer file for the computer, through the same save dialog as a document. */
  @JavascriptInterface public boolean saveAnswerFile(String text,String name){
   if(!allowed()||text==null||text.isEmpty()||text.length()>4L*1024L*1024L)return false;
   if(name==null||!name.matches("smartmaktab-answer-[A-Za-z0-9_-]{1,24}\\.json"))return false;
   try{
    if(pendingAnswerFile!=null){pendingAnswerFile.delete();pendingAnswerFile=null;}
    File file=File.createTempFile("smartmaktab-answer-",".json",getCacheDir());
    try(FileOutputStream out=new FileOutputStream(file)){out.write(text.getBytes(StandardCharsets.UTF_8));}
    pendingAnswerFile=file;pendingAnswerName=name;
    runOnUiThread(()->{
     Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
       .setType("application/json").putExtra(Intent.EXTRA_TITLE,pendingAnswerName);
     startActivityForResult(save,SAVE_PHONE_ANSWER);
    });
    return true;
   }catch(Exception error){return false;}
  }
 }

 private final class SqliteBridge {
  @JavascriptInterface public String getItem(String key){return trustedOrigin&&smartDb!=null&&!isDestroyed()?smartDb.getItem(key):null;}
  @JavascriptInterface public boolean setItem(String key,String value){return trustedOrigin&&smartDb!=null&&!isDestroyed()&&smartDb.setItem(key,value);}
  @JavascriptInterface public boolean removeItem(String key){return trustedOrigin&&smartDb!=null&&!isDestroyed()&&smartDb.removeItem(key);}
  @JavascriptInterface public String getAllJson(){return trustedOrigin&&smartDb!=null&&!isDestroyed()?smartDb.getAllJson():"{}";}
  @JavascriptInterface public boolean saveResumeSession(String role,String school,String lang,String route){return trustedOrigin&&smartDb!=null&&!isDestroyed()&&smartDb.saveResumeSession(role,school,lang,route);}
  @JavascriptInterface public boolean clearResumeRoute(){return trustedOrigin&&smartDb!=null&&!isDestroyed()&&smartDb.clearResumeRoute();}
  @JavascriptInterface public String getResumeRoute(){return trustedOrigin&&smartDb!=null&&!isDestroyed()?smartDb.getResumeRoute():null;}
 }

 private WebResourceResponse missing(){return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}

 private void handle(String message, JavaScriptReplyProxy reply){
  try{
   if(message==null||message.length()>150000)throw new IOException("limit");JSONObject args=new JSONObject(message);
   switch(args.getString("action")){
    case "downloadWindows":
     confirmWindows();reply.postMessage("ok");return;
    case "downloadOfflineWindows":
     confirmOfflineDownload(false);reply.postMessage("ok");return;
    case "downloadOfflineWindowsForSync":
     confirmOfflineDownload(true);reply.postMessage("ok");return;
    case "openFile":case "shareFile":
     Intent file=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(file,args.getString("action").equals("shareFile")?SHARE:OPEN);reply.postMessage("ok");return;
    case "begin":
     if(draft!=null||finalReply!=null)throw new IOException("busy");expected=args.getLong("size");if(expected<1||expected>LIMIT)throw new IOException("limit");
     fileName=args.getString("name");if(fileName.length()>110||!fileName.matches("[A-Za-z0-9._-]+"))throw new IOException("name");
     boolean offlineGrant=fileName.matches("SmartMaktab-[0-9a-fA-F-]{36}\\.grant\\.json");
     boolean offlineData=fileName.matches("SmartMaktab-[0-9a-fA-F-]{36}\\.smdat");
     fileMime=fileName.endsWith(".pdf")?"application/pdf":fileName.endsWith(".docx")?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":offlineGrant&&expected<=32768L?"application/json":offlineData&&expected<=50L*1024*1024?"application/octet-stream":null;
     if(fileMime==null)throw new IOException("type");
     draft=File.createTempFile("smartmaktab-",".tmp",getCacheDir());draftOut=new BufferedOutputStream(new FileOutputStream(draft));written=0;break;
    case "chunk":
     if(draftOut==null)throw new IOException("not_ready");byte[] bytes=Base64.decode(args.getString("chunk"),Base64.NO_WRAP);
     if(bytes.length>98304||written+bytes.length>expected)throw new IOException("limit");draftOut.write(bytes);written+=bytes.length;break;
    case "finish":
     if(draftOut==null||written!=expected)throw new IOException("length");draftOut.close();draftOut=null;
     Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(fileMime).putExtra(Intent.EXTRA_TITLE,fileName);
     startActivityForResult(save,SAVE);finalReply=reply;return;
    case "abort":clearDraft();break;
    default:throw new IOException("unsupported");
   }
   reply.postMessage("ok");
  }catch(Exception error){if(finalReply==null)clearDraft();reply.postMessage("error");}
 }

 @Override protected void onActivityResult(int id,int result,Intent data){
  super.onActivityResult(id,result,data);
  if(id==PICK&&picker!=null){ValueCallback<Uri[]> selected=picker;picker=null;selected.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));return;}
  Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
  if(id==SAVE_WINDOWS){saveWindows(uri);return;}
  if(id==SAVE_PHONE_ANSWER){saveTextFile(uri);return;}
  if(id==PHONE_TRANSFER_PICK){
   UriReader reader=pendingTransferRead;pendingTransferRead=null;
   if(reader!=null)reader.result(uri,null);
   return;
  }
  if(id==SAVE_OFFLINE_TREE){saveOfflinePairToTree(uri);return;}
  if(id==SAVE_OFFLINE_ZIP||id==SAVE_OFFLINE_SIG){saveOfflinePart(uri,id);return;}
  if(id==SAVE){JavaScriptReplyProxy reply=finalReply;finalReply=null;File file=draft;draft=null;
   if(uri==null||file==null){if(file!=null)file.delete();if(reply!=null)reply.postMessage("cancel");return;}
   new Thread(()->{String outcome="ok";try(InputStream in=new FileInputStream(file);OutputStream out=getContentResolver().openOutputStream(uri,"w")){
    if(out==null)throw new IOException("destination");byte[] bytes=new byte[65536];for(int n;(n=in.read(bytes))!=-1;)out.write(bytes,0,n);
   }catch(IOException error){outcome="error";}finally{file.delete();}String status=outcome;runOnUiThread(()->{if(reply!=null&&!isDestroyed())reply.postMessage(status);});}).start();return;
  }
  if(uri==null||!(id==OPEN||id==SHARE))return;
  String type=getContentResolver().getType(uri);if(type==null)type="application/octet-stream";
  Intent send=new Intent(id==SHARE?Intent.ACTION_SEND:Intent.ACTION_VIEW);if(id==SHARE){send.setType(type).putExtra(Intent.EXTRA_STREAM,uri);}else send.setDataAndType(uri,type);
  send.setClipData(ClipData.newRawUri("SmartMaktab",uri));send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
  try{startActivity(Intent.createChooser(send,"SmartMaktab"));}catch(ActivityNotFoundException ignored){Toast.makeText(this,"Барномаи мувофиқ ёфт нашуд",Toast.LENGTH_SHORT).show();}
 }

 @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
  super.onRequestPermissionsResult(code,permissions,results);if(code==MEDIA&&media!=null){PermissionRequest pending=media;String[] resources=mediaResources;media=null;mediaResources=null;
   boolean ok=results.length==permissions.length&&results.length>0;for(int r:results)ok &= r==PackageManager.PERMISSION_GRANTED;
   if(ok&&own(Uri.parse(view.getUrl())))pending.grant(resources);else pending.deny();}
 }

 private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}

 /**
  * Reads a chosen file as text, refusing anything that is not obviously the transfer file. The
  * size is bounded before reading, so a wrongly chosen file cannot fill the memory.
  */
 private String readTransferText(Uri uri) throws IOException{
  if(uri==null)throw new IOException("missing");
  String name=displayName(uri);
  if(name!=null&&name.length()>0&&!TRANSFER_NAME.matcher(name).matches())throw new IOException("name");
  try(InputStream in=getContentResolver().openInputStream(uri)){
   if(in==null)throw new IOException("unreadable");
   ByteArrayOutputStream out=new ByteArrayOutputStream();
   byte[] buffer=new byte[16384];long total=0;
   for(int n;(n=in.read(buffer))!=-1;){
    total+=n;if(total>MAX_TRANSFER_FILE)throw new IOException("limit");
    out.write(buffer,0,n);
   }
   if(total==0)throw new IOException("empty");
   return out.toString("UTF-8");
  }
 }

 private String displayName(Uri uri){
  try(Cursor cursor=getContentResolver().query(uri,null,null,null,null)){
   if(cursor!=null&&cursor.moveToFirst()){
    int index=cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
    if(index>=0)return cursor.getString(index);
   }
  }catch(Exception ignored){}
  return null;
 }

 private void saveTextFile(Uri uri){
  File file=pendingAnswerFile;pendingAnswerFile=null;
  if(uri==null||file==null){if(file!=null)file.delete();return;}
  new Thread(()->{
   try(InputStream in=new FileInputStream(file);OutputStream out=getContentResolver().openOutputStream(uri,"w")){
    if(out!=null){byte[] bytes=new byte[8192];for(int n;(n=in.read(bytes))!=-1;)out.write(bytes,0,n);}
   }catch(IOException ignored){}finally{file.delete();}
  }).start();
 }

 private static String formatBytes(long bytes){
  if(bytes<0)return "—";
  if(bytes<1024)return bytes+" Б";
  if(bytes<1024*1024)return String.format(Locale.US,"%.1f КБ",bytes/1024.0);
  return String.format(Locale.US,"%.1f МБ",bytes/(1024.0*1024.0));
 }

 private final class TransferDialog {
  final AlertDialog dialog;
  final TextView status;
  final ProgressBar bar;
  final TextView detail;
  final LinearLayout compactView;
  TransferDialog(String title,String initialMessage,Runnable onCancel){this(title,initialMessage,onCancel,false);}
  TransferDialog(String title,String initialMessage,Runnable onCancel,boolean compact){
   LinearLayout layout=new LinearLayout(MainActivity.this);
   layout.setOrientation(LinearLayout.VERTICAL);
   layout.setPadding(dp(22),dp(16),dp(22),dp(8));
   status=new TextView(MainActivity.this);
   status.setTextSize(TypedValue.COMPLEX_UNIT_SP,15);
   status.setTextColor(Color.rgb(24,55,44));
   status.setLineSpacing(0f,1.25f);
   status.setText(initialMessage);
   status.setPadding(0,0,0,dp(14));
   bar=new ProgressBar(MainActivity.this,null,android.R.attr.progressBarStyleHorizontal);
   bar.setIndeterminate(true);
   bar.setMax(100);
   bar.setProgress(0);
   LinearLayout.LayoutParams barParams=new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT);
   barParams.bottomMargin=dp(8);
   bar.setLayoutParams(barParams);
   detail=new TextView(MainActivity.this);
   detail.setTextSize(TypedValue.COMPLEX_UNIT_SP,13);
   detail.setTextColor(Color.rgb(74,99,88));
   detail.setText("");
   layout.addView(status);layout.addView(bar);layout.addView(detail);
   if(compact){
    compactView=layout;
    layout.setBackgroundColor(Color.rgb(245,250,247));
    layout.setElevation(dp(8));
    Button cancel=new Button(MainActivity.this);cancel.setText("Бекор кардан");
    cancel.setOnClickListener(v->onCancel.run());layout.addView(cancel);
    FrameLayout.LayoutParams params=new FrameLayout.LayoutParams(dp(240),ViewGroup.LayoutParams.WRAP_CONTENT,Gravity.BOTTOM|Gravity.END);
    params.setMargins(dp(8),dp(8),dp(8),dp(8));contentRoot.addView(layout,params);
    dialog=null;
   }else{
    compactView=null;
    dialog=new AlertDialog.Builder(MainActivity.this)
     .setTitle(title)
     .setView(layout)
     .setCancelable(false)
     .setNegativeButton("Бекор кардан",(d,w)->onCancel.run())
     .show();
   }
  }
  void setProgress(String msg,int percent,String detailText){
   runOnUiThread(()->{
    if(isDestroyed()||isFinishing()||(dialog!=null&&!dialog.isShowing())||(compactView!=null&&compactView.getParent()==null))return;
    bar.setIndeterminate(false);
    bar.setProgress(Math.max(0,Math.min(100,percent)));
    if(msg!=null)status.setText(msg);
    detail.setText(detailText!=null?detailText:(percent+"%"));
   });
  }
  void dismiss(){
   if(dialog!=null&&dialog.isShowing())dialog.dismiss();
   if(compactView!=null&&compactView.getParent() instanceof ViewGroup)((ViewGroup)compactView.getParent()).removeView(compactView);
  }
 }

 private void publishDirectSyncProgressToWeb(String state,int percent,long sent,long total){
  if(isDestroyed()||isFinishing()||view==null||!trustedOrigin)return;
  try{
   JSONObject payload=new JSONObject().put("state",state).put("percent",Math.max(0,Math.min(100,percent))).put("sent",sent).put("total",total);
   view.evaluateJavascript("window.dispatchEvent(new CustomEvent('sm:direct-sync-progress',{detail:"+payload.toString()+"}))",null);
  }catch(Exception ignored){}
 }

 private void publishDownloadProgressToWeb(String state,String kind,int percent,String detail){
  if(isDestroyed()||isFinishing()||view==null||!trustedOrigin)return;
  try{
   JSONObject payload=new JSONObject()
    .put("state",state)
    .put("kind",kind==null?"":kind)
    .put("percent",Math.max(0,Math.min(100,percent)))
    .put("detail",detail==null?"":detail);
   view.evaluateJavascript("window.dispatchEvent(new CustomEvent('sm:android-download-progress',{detail:"+payload.toString()+"}))",null);
  }catch(Exception ignored){}
 }

 private void onDownloadServiceSnapshot(ReleaseDownloadService.Snapshot snap){
  if(snap==null||isDestroyed()||isFinishing())return;
  if(snap.state==ReleaseDownloadService.STATE_RUNNING){
   if(activeDownloadBanner==null){
    activeDownloadBanner=new TransferDialog(
     snap.title,
     snap.message,
     ()->ReleaseDownloadService.cancelActive(MainActivity.this),
     true
    );
   }
   if(snap.percent>=0){
    activeDownloadBanner.setProgress(snap.message,snap.percent,snap.detail);
    publishDownloadProgressToWeb("running",snap.kind,snap.percent,snap.detail);
   }else{
    publishDownloadProgressToWeb("preparing",snap.kind,0,snap.detail);
   }
   return;
  }
  if(activeDownloadBanner!=null){
   activeDownloadBanner.dismiss();
   activeDownloadBanner=null;
  }
  if(snap.state==ReleaseDownloadService.STATE_READY_TO_SAVE){
   if(!activityResumed)return;
   ReleaseDownloadService.Snapshot ready=ReleaseDownloadService.consumeReadyForSave();
   if(ready==null)return;
   ReleaseDownloadService.acknowledgeTerminalState(this);
   publishDownloadProgressToWeb("ready",ready.kind,100,ready.detail);
   if(ReleaseDownloadService.KIND_EXE.equals(ready.kind)&&ready.windowsFile!=null&&ready.windowsRelease!=null){
    windowsBusy=true;
    windowsFile=ready.windowsFile;
    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT)
     .addCategory(Intent.CATEGORY_OPENABLE)
     .setType("application/octet-stream")
     .putExtra(Intent.EXTRA_TITLE,ready.windowsRelease.name);
    try{startActivityForResult(save,SAVE_WINDOWS);}
    catch(ActivityNotFoundException error){saveWindows(null);windowsToast("Интихоби ҷузвдон кушода нашуд.");}
   }else if(ReleaseDownloadService.KIND_OFFLINE.equals(ready.kind)&&ready.offlineFiles!=null&&ready.offlineRelease!=null){
    offlineBusy=true;
    offlineRelease=ready.offlineRelease;
    offlineFiles=ready.offlineFiles;
    if(offlineRetainForSync){
     try{
      OfflineSyncPackageCache.Pair cached=OfflineSyncPackageCache.store(this,offlineFiles,offlineRelease);
      offlineRetainForSync=false;
      publishDownloadProgressToWeb("prepared","offline",100,cached.archiveName);
      clearOfflineDownload();
      windowsToast("Бастаи имзошуда барои интиқоли QR омода аст. Ҳангоми ҳамоҳангсозии телефон → компютер он пешниҳод мешавад.");
      return;
     }catch(Exception cacheError){
      offlineRetainForSync=false;
      publishDownloadProgressToWeb("failed","offline",0,"cache_failed");
      windowsToast("Нусхаи маҳаллӣ барои QR омода нашуд; файли ZIP/SIG-ро метавон тавассути ҷузвдони интихобшуда захира кард.");
     }
    }
    promptOfflineFolderOrFallback();
   }
   return;
  }
  if(snap.state==ReleaseDownloadService.STATE_FAILED||snap.state==ReleaseDownloadService.STATE_CANCELLED){
   ReleaseDownloadService.acknowledgeTerminalState(this);
   windowsBusy=false;
   offlineBusy=false;
   offlineRetainForSync=false;
   publishDownloadProgressToWeb(snap.state==ReleaseDownloadService.STATE_CANCELLED?"cancelled":"failed",snap.kind,0,snap.message);
   if(snap.message!=null&&!snap.message.isEmpty())windowsToast(snap.message);
  }
 }

 private void confirmWindows(){
  if(windowsBusy||offlineBusy||ReleaseDownloadService.isBusy()){
   windowsToast("Боргирӣ аллакай дар ҷараён аст.");
   return;
  }
  windowsBusy=true;
  AlertDialog prompt=new AlertDialog.Builder(this).setTitle("Боргирӣ барои Windows")
   .setMessage("Насбкунандаи универсалии .exe дар замина боргирӣ мешавад (фоизи боргирӣ дар огоҳнома ва экран нишон дода мешавад, ҳатто агар барномаро пӯшед). Пас аз анҷом ҷузвдонро интихоб кунед, то файлро тавассути USB ба компютер гузаронед.")
   .setPositiveButton("Боргирӣ",(d,w)->{windowsBusy=false;ReleaseDownloadService.startDownload(this,ReleaseDownloadService.KIND_EXE);})
   .setNegativeButton("Бекор кардан",(d,w)->windowsBusy=false).create();
  prompt.setOnCancelListener(d->windowsBusy=false);prompt.show();
 }

 private void saveWindows(Uri uri){
  File file=windowsFile;windowsFile=null;
  if(uri==null||file==null){if(file!=null)file.delete();windowsBusy=false;return;}
  new Thread(()->{
   try(InputStream in=new FileInputStream(file);OutputStream out=getContentResolver().openOutputStream(uri,"w")){
    if(out==null)throw new IOException("destination");byte[] bytes=new byte[65536];for(int n;(n=in.read(bytes))!=-1;)out.write(bytes,0,n);
   }catch(IOException|RuntimeException error){
    try{DocumentsContract.deleteDocument(getContentResolver(),uri);}catch(Exception ignored){}
    file.delete();runOnUiThread(()->windowsSaved(false));return;
   }
   file.delete();runOnUiThread(()->windowsSaved(true));
  },"smartmaktab-windows-save").start();
 }

 private void windowsSaved(boolean ok){
  windowsBusy=false;if(isDestroyed())return;
  windowsToast(ok?"Файли EXE захира шуд. Онро тавассути USB ба компютер гузаронед.":"EXE захира нашуд. Ҷузвдон ва ҷойи холиро санҷед.");
 }

 private void confirmOfflineDownload(boolean forSync){
  if(offlineBusy||windowsBusy||ReleaseDownloadService.isBusy()){
   windowsToast("Боргирӣ аллакай дар ҷараён аст.");
   return;
  }
  offlineBusy=true;offlineRetainForSync=forSync;
  String message=forSync
    ?"Пакети ZIP ва SIG боргирӣ шуда, дар хотираи хусусии барнома барои интиқоли QR нигоҳ дошта мешавад. Пас аз омодагӣ онро аз равзанаи ҳамоҳангсозӣ ба компютер фиристодан мумкин аст."
    :"Телефон бастаи ZIP ва имзои SIG-ро дар замина бо нишон додани фоиз боргирӣ мекунад. Пас аз анҷом як ҷузвдонро интихоб кунед — ҳар ду файл якҷоя бе ивазкунии файлҳои мавҷуда захира мешаванд, то тавассути USB ба компютер гузаронед.";
  AlertDialog prompt=new AlertDialog.Builder(this).setTitle("Бастаи навсозӣ барои Windows")
   .setMessage(message)
   .setPositiveButton("Боргирӣ",(d,w)->{offlineBusy=false;ReleaseDownloadService.startDownload(this,ReleaseDownloadService.KIND_OFFLINE);})
   .setNegativeButton("Бекор кардан",(d,w)->{offlineBusy=false;offlineRetainForSync=false;}).create();
  prompt.setOnCancelListener(d->{offlineBusy=false;offlineRetainForSync=false;});prompt.show();
 }

 private void promptOfflineFolderOrFallback(){
  if(offlineRelease==null||offlineFiles==null){clearOfflineDownload();return;}
  Intent tree=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
   .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
  try{
   windowsToast("Ҷузвдонро барои захира кардани ZIP ва SIG интихоб кунед.");
   startActivityForResult(tree,SAVE_OFFLINE_TREE);
  }catch(ActivityNotFoundException error){
   promptOfflineSave(SAVE_OFFLINE_ZIP);
  }
 }

 private boolean treeHasChildNamed(ContentResolver resolver,Uri treeUri,Uri parentDocUri,String wantedName){
  Uri childrenUri=DocumentsContract.buildChildDocumentsUriUsingTree(treeUri,DocumentsContract.getDocumentId(parentDocUri));
  try(Cursor c=resolver.query(childrenUri,new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME},null,null,null)){
   if(c==null)return false;
   while(c.moveToNext()){
    String existing=c.getString(0);
    if(wantedName.equalsIgnoreCase(existing))return true;
   }
  }catch(Exception ignored){}
  return false;
 }

 private void copyFileToNewDocument(ContentResolver resolver,Uri parentDocUri,String exactName,File src) throws IOException {
  Uri created=DocumentsContract.createDocument(resolver,parentDocUri,"application/octet-stream",exactName);
  if(created==null)throw new IOException("create_failed");
  try(InputStream in=new FileInputStream(src);OutputStream out=resolver.openOutputStream(created,"w")){
   if(out==null)throw new IOException("stream_failed");
   byte[] buf=new byte[65536];
   for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
  }catch(IOException|RuntimeException err){
   try{DocumentsContract.deleteDocument(resolver,created);}catch(Exception ignored){}
   throw err instanceof IOException?(IOException)err:new IOException(err);
  }
 }

 private void saveOfflinePairToTree(Uri treeUri){
  final OfflineWebRelease rel=offlineRelease;
  final OfflineWebRelease.DownloadedFiles files=offlineFiles;
  if(treeUri==null||rel==null||files==null){
   clearOfflineDownload();
   windowsToast("Захира бекор шуд.");
   return;
  }
  new Thread(()->{
   boolean ok=false;
   try{
    ContentResolver resolver=getContentResolver();
    Uri targetParent=DocumentsContract.buildDocumentUriUsingTree(treeUri,DocumentsContract.getTreeDocumentId(treeUri));
    if(treeHasChildNamed(resolver,treeUri,targetParent,rel.archiveName)||treeHasChildNamed(resolver,treeUri,targetParent,rel.signatureName)){
     String folderName="SmartMaktab-Web-"+rel.version+"-"+(System.currentTimeMillis()/1000L);
     Uri subDir=DocumentsContract.createDocument(resolver,targetParent,DocumentsContract.Document.MIME_TYPE_DIR,folderName);
     if(subDir==null)throw new IOException("mkdir_failed");
     targetParent=subDir;
    }
    copyFileToNewDocument(resolver,targetParent,rel.archiveName,files.archive);
    copyFileToNewDocument(resolver,targetParent,rel.signatureName,files.signature);
    ok=true;
   }catch(Exception ignored){ok=false;}
   final boolean saved=ok;
   runOnUiThread(()->{
    if(isDestroyed()||isFinishing()){files.delete();return;}
    if(saved){
     clearOfflineDownload();
     windowsToast("Ҳар ду файл (ZIP ва SIG) якҷоя захира шуданд. Онҳоро тавассути USB ба компютер гузаронед.");
    }else{
     promptOfflineSave(SAVE_OFFLINE_ZIP);
    }
   });
  },"smartmaktab-offline-tree-save").start();
 }

 private void promptOfflineSave(int part){
  if(offlineRelease==null||offlineFiles==null){clearOfflineDownload();return;}
  String name=part==SAVE_OFFLINE_ZIP?offlineRelease.archiveName:offlineRelease.signatureName;
  Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,name);
  try{startActivityForResult(save,part);}catch(ActivityNotFoundException error){clearOfflineDownload();windowsToast("Захира кардани файл кушода нашуд.");}
 }
 private void saveOfflinePart(Uri uri,int part){
  final OfflineWebRelease.DownloadedFiles files=offlineFiles;
  if(uri==null||files==null){clearOfflineDownload();windowsToast(part==SAVE_OFFLINE_SIG?"Имзо захира нашуд; ҳар ду файл лозим аст.":"Захира бекор шуд.");return;}
  final File src=part==SAVE_OFFLINE_ZIP?files.archive:files.signature;
  new Thread(()->{
   boolean success=false;
   try(InputStream in=new FileInputStream(src);OutputStream out=getContentResolver().openOutputStream(uri,"w")){
    if(out==null)throw new IOException("destination");byte[] buffer=new byte[65536];for(int n;(n=in.read(buffer))!=-1;)out.write(buffer,0,n);success=true;
   }catch(IOException|RuntimeException ignored){success=false;}
   final boolean ok=success;
   runOnUiThread(()->{
    if(isDestroyed()||isFinishing()){files.delete();return;}
    if(!ok){clearOfflineDownload();windowsToast("Файл пурра захира нашуд. Онро санҷида, дубора боргирӣ кунед.");return;}
    if(part==SAVE_OFFLINE_ZIP){windowsToast("Акнун имзоро дар ҳамон ҷузвдон захира кунед.");promptOfflineSave(SAVE_OFFLINE_SIG);}
    else{clearOfflineDownload();windowsToast("Ҳар ду файл захира шуданд. Онҳоро тавассути USB ба компютер гузаронед.");}
   });
  },"smartmaktab-offline-save").start();
 }
 private void clearOfflineDownload(){if(offlineFiles!=null)offlineFiles.delete();offlineFiles=null;offlineRelease=null;offlineBusy=false;}

 private void windowsToast(String text){Toast.makeText(this,text,Toast.LENGTH_LONG).show();}
 private void clearDraft(){if(draftOut!=null)try{draftOut.close();}catch(IOException ignored){}draftOut=null;if(draft!=null)draft.delete();draft=null;}

 @Override public void onBackPressed(){
  if(view==null){finish();return;}
  view.evaluateJavascript("Boolean(window.smartMaktabBack && window.smartMaktabBack())",handled->{
   if("true".equals(handled)){
    lastBackPressMs=0L;
    return;
   }
   String currentUrl=view.getUrl();
   boolean inCabinet=currentUrl!=null&&(currentUrl.contains("/cabinets/")||currentUrl.contains("/admin"));
   if(!inCabinet&&view.canGoBack()){
    view.goBack();
    return;
   }
   long now=SystemClock.elapsedRealtime();
   if(now-lastBackPressMs<2200L){
    finish();
   }else{
    lastBackPressMs=now;
    Toast.makeText(MainActivity.this,"Барои баромадан аз барнома боз як бори дигар пахш кунед",Toast.LENGTH_SHORT).show();
   }
  });
 }

 private void requestInitialPermissions(){
  if(getSharedPreferences("smartmaktab",MODE_PRIVATE).getBoolean("permissions_requested",false))return;
  getSharedPreferences("smartmaktab",MODE_PRIVATE).edit().putBoolean("permissions_requested",true).apply();
  ArrayList<String> needed=new ArrayList<>();
  if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.CAMERA);
  if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.RECORD_AUDIO);
  if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.POST_NOTIFICATIONS);
  if(!needed.isEmpty())requestPermissions(needed.toArray(new String[0]),100);
 }

 @Override protected void onResume(){
  super.onResume();
  activityResumed=true;
  ReleaseDownloadService.setListener(downloadListener);
  handleConnectivityUpdate(hasNetwork());
 }

 @Override protected void onPause(){
  activityResumed=false;
  uiHandler.removeCallbacks(scheduledProbeTask);
  uiHandler.removeCallbacks(deferredReloadCheckTask);
  super.onPause();
 }

 @Override protected void onDestroy(){
  activityResumed=false;
  ReleaseDownloadService.clearListener(downloadListener);
  if(activeDownloadBanner!=null){activeDownloadBanner.dismiss();activeDownloadBanner=null;}
  uiHandler.removeCallbacksAndMessages(null);
  unregisterConnectivityCallback();
  // Background downloads in ReleaseDownloadService intentionally survive Activity destruction;
  // only clean up files already handed off to a cancelled local save dialog.
  clearOfflineDownload();
  if(windowsFile!=null){windowsFile.delete();windowsFile=null;}
  clearDraft();if(picker!=null)picker.onReceiveValue(null);if(media!=null)media.deny();if(smartDb!=null)smartDb.close();view.destroy();super.onDestroy();
 }
}
