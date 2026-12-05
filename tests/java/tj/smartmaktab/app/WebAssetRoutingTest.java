package tj.smartmaktab.app;

public final class WebAssetRoutingTest {

 static void check(boolean ok, String message) {
  if (!ok) throw new AssertionError(message);
 }

 public static void main(String[] args) {
  testOnlineToOfflineToOnlineCycle();
  testUnreachableSiteWithActiveNetworkAndRecovery();
  testDirtyPageDefersReloadWithoutMixingVersions();
  testStaleProbesAndCaptivePortalRejection();
  System.out.println("WebAssetRoutingTest: ok");
 }

 private static void testOnlineToOfflineToOnlineCycle() {
  WebAssetRouting routing = new WebAssetRouting(true, true);
  check(routing.activePageSource() == WebAssetRouting.Source.LIVE, "starts live when network is reported");
  check(routing.desiredSource() == WebAssetRouting.Source.LIVE, "desired starts live");

  check(
   routing.onInterceptRequest(true, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "online main frame uses network"
  );
  check(
   routing.onInterceptRequest(false, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "online subresource uses network"
  );

  // Online -> Offline: network drops while LIVE page is open.
  boolean probeOnDrop = routing.onNetworkStateChanged(false);
  check(!probeOnDrop, "no probe when network is lost");
  check(routing.desiredSource() == WebAssetRouting.Source.BUNDLED, "desired switches to bundled");
  check(
   routing.activePageSource() == WebAssetRouting.Source.LIVE,
   "open LIVE page keeps LIVE source until navigation so versions never mix"
  );
  check(
   routing.onInterceptRequest(false, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "subresource on open LIVE page never mixes bundled files"
  );

  // Next main-frame navigation pins BUNDLED atomically.
  check(
   routing.onInterceptRequest(true, true, false) == WebAssetRouting.InterceptAction.SERVE_BUNDLED,
   "offline main-frame navigation switches to bundled"
  );
  check(routing.activePageSource() == WebAssetRouting.Source.BUNDLED, "active page is now bundled");
  check(
   routing.onInterceptRequest(false, true, false) == WebAssetRouting.InterceptAction.SERVE_BUNDLED,
   "offline subresources come from bundle"
  );

  // Offline -> Online: network returns, probe verifies live origin, idle page reloads cleanly.
  boolean shouldProbe = routing.onNetworkStateChanged(true);
  check(shouldProbe, "network restoration requests live origin probe");
  check(
   routing.activePageSource() == WebAssetRouting.Source.BUNDLED,
   "bundled page stays bundled while probe is running"
  );
  int epoch = routing.beginReachabilityProbe();
  check(epoch > 0, "probe epoch issued");
  WebAssetRouting.TransitionDecision decision = routing.onProbeCompleted(epoch, true, true);
  check(
   decision == WebAssetRouting.TransitionDecision.RELOAD_TO_LIVE_NOW,
   "idle bundled page reloads to live once verified"
  );
  routing.prepareMainFrameNavigation();
  check(
   routing.onInterceptRequest(true, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "reloaded main frame uses live network"
  );
  check(routing.activePageSource() == WebAssetRouting.Source.LIVE, "active page restored to live");
  check(
   routing.onInterceptRequest(false, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "subresources on restored live page use network"
  );
 }

 private static void testUnreachableSiteWithActiveNetworkAndRecovery() {
  // Network reports internet capability, but live site fails to load.
  WebAssetRouting routing = new WebAssetRouting(true, true);
  String cabUrl = "https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html?lang=tg";

  boolean fallback = routing.onMainFrameFailure(cabUrl + "#top", true);
  check(fallback, "unreachable live host falls back to bundled release");
  check(routing.activePageSource() == WebAssetRouting.Source.BUNDLED, "active source is bundled");
  check(routing.desiredSource() == WebAssetRouting.Source.BUNDLED, "desired source is bundled");
  check(!routing.isLiveReachable(), "live marked unreachable");

  // Loop guard: if bundled load of the exact same URL also fails immediately, do not loop.
  boolean secondFailure = routing.onMainFrameFailure(cabUrl, true);
  check(!secondFailure, "second failure on same bundled URL stops retry loop");

  // Re-establish normal bundled page load.
  routing.onMainFrameFailure(cabUrl, true);
  routing.onMainFrameFinished(cabUrl, true);
  check(routing.shouldProbeLiveOrigin(), "connected network with unreachable host still schedules probes");

  // Probe 1 fails (captive portal / upstream outage continues while Wi-Fi stays connected).
  int e1 = routing.beginReachabilityProbe();
  check(
   routing.onProbeCompleted(e1, false, true) == WebAssetRouting.TransitionDecision.STAY_OFFLINE_RETRY_LATER,
   "failed probe stays offline and schedules retry"
  );
  check(routing.desiredSource() == WebAssetRouting.Source.BUNDLED, "still bundled after failed probe");
  long d1 = routing.nextRetryDelayMs();
  int e2 = routing.beginReachabilityProbe();
  routing.onProbeCompleted(e2, false, true);
  long d2 = routing.nextRetryDelayMs();
  check(d2 >= d1 && d2 <= 30000L, "retry backoff grows and caps at 30s");

  // Probe 3 succeeds on the SAME connected network without any interface toggle.
  int e3 = routing.beginReachabilityProbe();
  check(
   routing.onProbeCompleted(e3, true, true) == WebAssetRouting.TransitionDecision.RELOAD_TO_LIVE_NOW,
   "recovers to live once origin becomes reachable on same network"
  );
  check(routing.isLiveReachable(), "live marked reachable again");
 }

 private static void testDirtyPageDefersReloadWithoutMixingVersions() {
  WebAssetRouting routing = new WebAssetRouting(true, false);
  check(routing.activePageSource() == WebAssetRouting.Source.BUNDLED, "offline startup uses bundled");

  check(routing.onNetworkStateChanged(true), "network becomes available");
  int epoch = routing.beginReachabilityProbe();
  // User is actively typing in Word editor / input (`pageSafeToReloadNow == false`).
  WebAssetRouting.TransitionDecision decision = routing.onProbeCompleted(epoch, true, false);
  check(
   decision == WebAssetRouting.TransitionDecision.DEFER_UNTIL_NEXT_NAVIGATION,
   "dirty editor defers immediate reload so local work in progress is never interrupted"
  );
  check(routing.desiredSource() == WebAssetRouting.Source.LIVE, "next navigation will use live");
  check(routing.activePageSource() == WebAssetRouting.Source.BUNDLED, "current page remains pinned to bundled");

  // Subresources and same-origin iframes on the current page MUST stay bundled!
  check(
   routing.onInterceptRequest(false, true, false) == WebAssetRouting.InterceptAction.SERVE_BUNDLED,
   "subresources on deferred bundled page stay bundled (no version mixing)"
  );

  // Allowed cloud API call works even while page assets are bundled!
  check(
   routing.onInterceptRequest(false, false, true) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "allowed Supabase/book subresource can use restored network"
  );
  check(
   routing.onInterceptRequest(false, false, false) == WebAssetRouting.InterceptAction.BLOCK,
   "disallowed third-party subresource remains blocked"
  );

  // Next main-frame navigation cleanly transitions to LIVE.
  check(
   routing.onInterceptRequest(true, true, false) == WebAssetRouting.InterceptAction.USE_NETWORK,
   "subsequent main-frame navigation switches cleanly to live"
  );
  check(routing.activePageSource() == WebAssetRouting.Source.LIVE, "active source is now live");
 }

 private static void testStaleProbesAndCaptivePortalRejection() {
  WebAssetRouting routing = new WebAssetRouting(true, false);
  routing.onNetworkStateChanged(true);
  int staleEpoch = routing.beginReachabilityProbe();
  // Network drops before probe finishes.
  routing.onNetworkStateChanged(false);
  check(
   routing.onProbeCompleted(staleEpoch, true, true) == WebAssetRouting.TransitionDecision.NONE,
   "stale probe completing after disconnect is ignored"
  );
  check(routing.desiredSource() == WebAssetRouting.Source.BUNDLED, "stays bundled after stale probe");

  check(!WebAssetRouting.parseSafeToReloadJsResult("null"), "null eval result is treated as busy");
  check(!WebAssetRouting.parseSafeToReloadJsResult("\"busy\""), "busy eval result defers reload");
  check(WebAssetRouting.parseSafeToReloadJsResult("\"safe\""), "quoted safe eval result allows reload");

  check(
   !WebAssetRouting.isValidManifestProbeResponse(302, "text/html", ""),
   "captive portal redirect rejected"
  );
  check(
   !WebAssetRouting.isValidManifestProbeResponse(200, "text/html; charset=utf-8", "<html>SmartMaktab login</html>"),
   "captive portal 200 HTML rejected even if it mentions SmartMaktab"
  );
  check(
   !WebAssetRouting.isValidManifestProbeResponse(503, "application/json", "{\"name\":\"SmartMaktab\",\"start_url\":\"./\"}"),
   "HTTP 503 rejected"
  );
  check(
   WebAssetRouting.isValidManifestProbeResponse(
    200,
    "application/manifest+json",
    "{\n  \"name\": \"SmartMaktab\",\n  \"start_url\": \"./index.html\"\n}"
   ),
   "valid SmartMaktab manifest accepted"
  );
  check(
   !WebAssetRouting.probeLiveManifest("http://smartmaktabtj.github.io/smartmaktab/manifest.webmanifest", 1000),
   "plain HTTP probe URL rejected"
  );
 }
}
