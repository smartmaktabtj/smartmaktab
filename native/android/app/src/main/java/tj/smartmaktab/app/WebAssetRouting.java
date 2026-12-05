package tj.smartmaktab.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Pure, device-independent routing and version-coherence state machine for the Android WebView.
 *
 * Guarantees:
 *  1. Supports full online -> offline -> online cycles, including networks that report
 *     NET_CAPABILITY_INTERNET while the live origin is unreachable (captive portal, DNS/TLS
 *     failure, or HTTP 5xx).
 *  2. Pins `activePageSource` per top-level navigation (`isMainFrame == true`) so subresources
 *     (`.mjs`, `.js`, `.css`, `.json`, same-origin iframes) NEVER mix bundled and live web
 *     asset versions inside an already-loaded page.
 *  3. Rejects captive-portal 200 HTML / 3xx redirects when probing live reachability, and
 *     defers live reload if the user has an active editor, modal dialog, or dirty input.
 */
public final class WebAssetRouting {
 public enum Source { LIVE, BUNDLED }
 public enum InterceptAction { USE_NETWORK, SERVE_BUNDLED, BLOCK }
 public enum TransitionDecision {
  NONE,
  ALREADY_LIVE,
  STAY_OFFLINE_RETRY_LATER,
  RELOAD_TO_LIVE_NOW,
  DEFER_UNTIL_NEXT_NAVIGATION
 }

 public static final String SAFE_TO_RELOAD_JS =
  "(function(){try{" +
  "if(window.__smTransferBusy===true)return 'busy';" +
  "if(document.querySelector('.sm-we-overlay,[data-we-save],dialog[open]'))return 'busy';" +
  "var a=document.activeElement;" +
  "if(a&&(a.isContentEditable||a.tagName==='INPUT'||a.tagName==='TEXTAREA'||a.tagName==='SELECT'))return 'busy';" +
  "return 'safe';" +
  "}catch(e){return 'busy';}})()";

 private final boolean hasBundledWeb;
 private boolean networkReported;
 private boolean liveReachable;
 private Source desiredSource;
 private Source activePageSource;
 private String lastBundledFallbackUrl;
 private int probeEpoch;
 private int consecutiveProbeFailures;

 public WebAssetRouting(boolean hasBundledWeb, boolean initialNetworkReported) {
  this.hasBundledWeb = hasBundledWeb;
  this.networkReported = initialNetworkReported;
  if (!initialNetworkReported && hasBundledWeb) {
   this.liveReachable = false;
   this.desiredSource = Source.BUNDLED;
   this.activePageSource = Source.BUNDLED;
  } else {
   this.liveReachable = initialNetworkReported;
   this.desiredSource = Source.LIVE;
   this.activePageSource = Source.LIVE;
  }
 }

 public synchronized Source activePageSource() { return activePageSource; }
 public synchronized Source desiredSource() { return desiredSource; }
 public synchronized boolean isLiveReachable() { return liveReachable; }
 public synchronized boolean isNetworkReported() { return networkReported; }
 public synchronized boolean isOfflineBundleActive() { return activePageSource == Source.BUNDLED; }

 public synchronized boolean shouldProbeLiveOrigin() {
  return hasBundledWeb && networkReported && (desiredSource == Source.BUNDLED || activePageSource == Source.BUNDLED || !liveReachable);
 }

 /**
  * Decides how WebViewClient.shouldInterceptRequest handles a request.
  * `activePageSource` ONLY changes on `isMainFrame == true` for own URLs, ensuring that
  * all subresources and child frames of a loaded page come from one coherent release.
  */
 public synchronized InterceptAction onInterceptRequest(
  boolean isMainFrame,
  boolean isOwnUrl,
  boolean isAllowedExternalSubresource
 ) {
  if (isOwnUrl) {
   if (isMainFrame) {
    activePageSource = desiredSource;
   }
   return activePageSource == Source.BUNDLED
    ? InterceptAction.SERVE_BUNDLED
    : InterceptAction.USE_NETWORK;
  }
  if (isMainFrame) {
   return InterceptAction.BLOCK;
  }
  return isAllowedExternalSubresource ? InterceptAction.USE_NETWORK : InterceptAction.BLOCK;
 }

 /**
  * Explicitly prepares a top-level reload into `desiredSource` (used right before `loadUrl`
  * when `shouldInterceptRequest` may fire asynchronously).
  */
 public synchronized Source prepareMainFrameNavigation() {
  activePageSource = desiredSource;
  return activePageSource;
 }

 /**
  * Handles main-frame network errors or HTTP >= 500 responses on `LIVE_HOST`.
  * Returns `true` if the caller should immediately retry `failedUrl` from the verified bundle.
  */
 public synchronized boolean onMainFrameFailure(String failedUrl, boolean isOwnUrl) {
  if (!isOwnUrl || !hasBundledWeb) return false;
  String norm = normalizeUrlKey(failedUrl);
  if (activePageSource == Source.BUNDLED && norm.equals(lastBundledFallbackUrl)) {
   lastBundledFallbackUrl = null;
   return false;
  }
  liveReachable = false;
  desiredSource = Source.BUNDLED;
  activePageSource = Source.BUNDLED;
  lastBundledFallbackUrl = norm;
  consecutiveProbeFailures = Math.max(1, consecutiveProbeFailures);
  return true;
 }

 public synchronized void onMainFrameFinished(String loadedUrl, boolean isOwnUrl) {
  if (!isOwnUrl) return;
  lastBundledFallbackUrl = null;
  if (activePageSource == Source.LIVE) {
   liveReachable = true;
   consecutiveProbeFailures = 0;
  }
 }

 /**
  * Called when OS network capabilities change (`onAvailable`, `onCapabilitiesChanged`, `onLost`).
  * Returns `true` if the caller should run an asynchronous HTTPS reachability probe.
  */
 public synchronized boolean onNetworkStateChanged(boolean hasInternetCapability) {
  this.networkReported = hasInternetCapability;
  this.probeEpoch++;
  if (!hasInternetCapability) {
   this.liveReachable = false;
   this.consecutiveProbeFailures = 0;
   if (hasBundledWeb) {
    this.desiredSource = Source.BUNDLED;
   }
   return false;
  }
  if (!hasBundledWeb) {
   this.desiredSource = Source.LIVE;
   return false;
  }
  return shouldProbeLiveOrigin();
 }

 public synchronized int beginReachabilityProbe() {
  if (!hasBundledWeb || !networkReported) return -1;
  return ++probeEpoch;
 }

 public synchronized TransitionDecision onProbeCompleted(
  int epoch,
  boolean reachable,
  boolean pageSafeToReloadNow
 ) {
  if (epoch <= 0 || epoch != probeEpoch || !networkReported) {
   return TransitionDecision.NONE;
  }
  if (!reachable) {
   liveReachable = false;
   consecutiveProbeFailures = Math.min(10, consecutiveProbeFailures + 1);
   if (hasBundledWeb) {
    desiredSource = Source.BUNDLED;
   }
   return TransitionDecision.STAY_OFFLINE_RETRY_LATER;
  }
  liveReachable = true;
  consecutiveProbeFailures = 0;
  desiredSource = Source.LIVE;
  if (activePageSource == Source.BUNDLED) {
   return pageSafeToReloadNow
    ? TransitionDecision.RELOAD_TO_LIVE_NOW
    : TransitionDecision.DEFER_UNTIL_NEXT_NAVIGATION;
  }
  return TransitionDecision.ALREADY_LIVE;
 }

 public synchronized long nextRetryDelayMs() {
  int shift = Math.min(2, Math.max(0, consecutiveProbeFailures - 1));
  long delay = 5000L * (1L << shift);
  return Math.min(30000L, delay);
 }

 public static boolean parseSafeToReloadJsResult(String rawEvalResult) {
  if (rawEvalResult == null) return false;
  String trimmed = rawEvalResult.trim();
  return "\"safe\"".equals(trimmed) || "safe".equals(trimmed);
 }

 public static boolean isValidManifestProbeResponse(int statusCode, String contentType, String body) {
  if (statusCode != 200 || body == null) return false;
  String ct = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
  if (ct.contains("text/html")) return false;
  String trimmed = body.trim();
  return trimmed.startsWith("{")
   && trimmed.contains("\"SmartMaktab\"")
   && trimmed.contains("\"start_url\"");
 }

 public static boolean probeLiveManifest(String httpsManifestUrl, int timeoutMs) {
  if (httpsManifestUrl == null || !httpsManifestUrl.regionMatches(true, 0, "https://", 0, 8)) {
   return false;
  }
  HttpURLConnection conn = null;
  try {
   conn = (HttpURLConnection) new URL(httpsManifestUrl).openConnection();
   conn.setInstanceFollowRedirects(false);
   conn.setRequestMethod("GET");
   conn.setConnectTimeout(Math.max(1000, timeoutMs));
   conn.setReadTimeout(Math.max(1000, timeoutMs));
   conn.setUseCaches(false);
   conn.setRequestProperty("Cache-Control", "no-cache");
   conn.setRequestProperty("Pragma", "no-cache");
   conn.setRequestProperty("Accept", "application/manifest+json, application/json");
   int code = conn.getResponseCode();
   if (code != 200) return false;
   String ct = conn.getContentType();
   try (InputStream in = conn.getInputStream()) {
    if (in == null) return false;
    ByteArrayOutputStream out = new ByteArrayOutputStream(1024);
    byte[] buf = new byte[1024];
    int total = 0;
    for (int n; (n = in.read(buf)) != -1; ) {
     total += n;
     if (total > 16384) return false;
     out.write(buf, 0, n);
    }
    String body = new String(out.toByteArray(), StandardCharsets.UTF_8);
    return isValidManifestProbeResponse(code, ct, body);
   }
  } catch (Exception ignored) {
   return false;
  } finally {
   if (conn != null) conn.disconnect();
  }
 }

 private static String normalizeUrlKey(String rawUrl) {
  if (rawUrl == null) return "";
  int hash = rawUrl.indexOf('#');
  return (hash >= 0 ? rawUrl.substring(0, hash) : rawUrl).trim();
 }
}
