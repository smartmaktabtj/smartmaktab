package tj.smartmaktab.app;

/**
 * The key rules of the phone's store, on the JVM.
 *
 * <p>These are the rules that decide which rows the store will accept. They matter for the
 * transfer queue, whose keys carry the account, the school, the position and the document: a rule
 * that is too loose would let one scope's row be read as another's, and a rule that is too tight
 * would silently drop a queued document. No device is needed for any of it.
 */
public final class KeyRulesTest {

 static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }

 public static void main(String[] args) {
  String user = "c0000000-0000-4000-8000-000000000005";
  String org = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  String cabinet = "school-teacher";

  // Ordinary settings still work.
  check(KeyRules.valid("smartmaktab.profile.v1"), "a profile key");
  check(KeyRules.valid("smartmaktab.cloud.session.v1"), "a session key");
  check(KeyRules.valid("smartmaktab.offline.docs.v1." + cabinet + "." + org + "." + user), "a scoped key");

  // The transfer queue, in all four of its shapes.
  String base = "smartmaktab.phone.queue.1.";
  check(KeyRules.valid(base + "pending." + org + "." + cabinet + "." + user + ".doc-1"), "a pending document");
  check(KeyRules.valid(base + "sent." + org + "." + cabinet + "." + user + ".tr-1.doc-1"), "a receipt");
  check(KeyRules.valid(base + "transfer." + org + "." + cabinet + "." + user + ".tr-1"), "a transfer marker");
  check(KeyRules.valid(base + "confirmed." + org + "." + cabinet + "." + user + ".doc-1"), "a confirmation");

  // And nothing that could escape: no slashes, no spaces, no empty tail, nothing unbounded.
  check(!KeyRules.valid(base + "pending." + org + "/../other"), "a path-like key is refused");
  check(!KeyRules.valid(base + "pending." + org + " " + cabinet), "a key with a space is refused");
  check(!KeyRules.valid(base), "a bare prefix is refused (too short to carry a scope)");
  check(!KeyRules.valid(base + "pending." + "x".repeat(600)), "an oversized key is refused");
  check(!KeyRules.valid(""), "an empty key is refused");
  check(!KeyRules.valid(null), "a null key is refused");
  check(!KeyRules.valid("smartmaktab.phone.queue.2.pending." + org), "another queue generation is not this one");

  // Routes, which the store also guards: only a cabinet page, only a known language.
  check(KeyRules.validRoute("cabinets/school/teacher.html?school=school-1&lang=tg"), "a cabinet route");
  check(KeyRules.validRoute("cabinets/school/teacher.html?lang=ru"), "a cabinet route without a school");
  check(!KeyRules.validRoute("cabinets/school/teacher.html?lang=en"), "an unknown language is refused");
  check(!KeyRules.validRoute("https://example.test/"), "a foreign address is refused");
  check(!KeyRules.validRoute("cabinets/school/../../secret.html?lang=tg"), "a climbing route is refused");

  System.out.println("KeyRulesTest: ok");
 }
}
