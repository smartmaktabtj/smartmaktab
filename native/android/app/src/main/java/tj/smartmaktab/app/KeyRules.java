package tj.smartmaktab.app;

import java.util.regex.Pattern;

/**
 * Which keys, and which routes, the phone's store accepts.
 *
 * <p>Separated from {@link SmartMaktabDb} so that the rules can be tested without Android: the
 * map itself needs a device, the rules do not. Nothing else changed — the patterns are the same
 * ones the store used before, moved into one place with their reasons.
 */
final class KeyRules {

 private KeyRules() {}

 private static final Pattern LEGACY = Pattern.compile("[A-Za-z0-9._:-]{1,128}");
 // Scope-bound keys carry the position, the school and the account in their name, so they are
 // longer than a legacy key. They are still one flat row: the schema is unchanged and an older
 // build keeps reading the legacy key it already knows.
 private static final Pattern SCOPED = Pattern.compile("smartmaktab\\.v2\\.[A-Za-z0-9._:-]{1,512}");
 // The transfer queue is one flat family of rows, named by account, school, position and
 // document, so a receipt for one transfer can never be read as a receipt for another.
 private static final Pattern QUEUE = Pattern.compile("smartmaktab\\.phone\\.queue\\.1\\.[A-Za-z0-9._:-]{1,480}");
 private static final Pattern OFFLINE_DOCS = Pattern.compile("smartmaktab\\.offline\\.docs\\.(?:v1|queue\\.v1|sync\\.v1|1)\\.[A-Za-z0-9._:-]{1,420}");
 private static final Pattern ROUTE = Pattern.compile("cabinets/(?:[a-z-]+/)*[a-z-]+\\.html\\?(?:school=[a-z0-9-]+&)?lang=(?:tg|ru)");

 static boolean valid(String key) {
  if (key == null) return false;
  if (key.startsWith("smartmaktab.v2.")) return SCOPED.matcher(key).matches();
  if (key.startsWith("smartmaktab.phone.queue.")) return QUEUE.matcher(key).matches();
  if (key.startsWith("smartmaktab.offline.docs.")) return OFFLINE_DOCS.matcher(key).matches();
  return LEGACY.matcher(key).matches();
 }

 static boolean validRoute(String route) {
  return route != null && route.length() <= 240 && ROUTE.matcher(route).matches();
 }
}
