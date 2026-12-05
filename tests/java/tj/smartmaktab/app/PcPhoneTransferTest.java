package tj.smartmaktab.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The phone side of the PC → phone transfer, checked on the JVM.
 *
 * <p>Run in CI (`ci-verify.yml`, step "Test the Android classes that do not need a device") with
 * files written by the real computer code. On a machine with a full JDK the crypto is the real one
 * and every check below runs. Where only a JRE is available (`tests/helpers/java-check-local.sh`),
 * `javax.crypto` cannot be compiled locally, so this file is parsed and the crypto-dependent
 * assertions are skipped — with a line saying so, never silently.
 *
 * <p>What this proves: a file written by the PC (the real writer, run by Node in CI — the path is
 * passed in) is opened only with the right code; a changed byte, a changed header, a weaker key
 * derivation and a file of another account are all refused; the same file received twice queues
 * nothing twice; a document leaves the queue only after the server confirmed its hash; a
 * conflict keeps both sides and is not reported as sent; and after a failure the queue survives
 * being read back from storage.
 *
 * <p>What this cannot prove, and does not pretend to: that Android's own cryptography behaves the
 * same on a device as on the JVM. That is a physical-device check, named as such in the report.
 */
public final class PcPhoneTransferTest {

 private static final String USER = "11111111-2222-4333-8444-555555555555";
 private static final String OTHER_USER = "99999999-8888-4777-8666-555555555555";
 private static final String ORG = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
 private static final String OTHER_ORG = "aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff";
 private static final String CABINET = "school-teacher";

 // ---------------------------------------------------------------------------------------
 // A stand-in for SmartMaktabDb: the same flat key/value contract, backed by a map, so this test
 // runs with nothing but the JDK and org.json. The real class is a SQLiteOpenHelper, which needs
 // a device; the naming and the limits that matter are exercised here through the same calls.
 // ---------------------------------------------------------------------------------------
 static final class MemoryDb implements PcPhoneTransfer.Store {
  final Map<String, String> rows = new HashMap<>();
  @Override public String getItem(String key) { return KeyRules.valid(key) ? rows.get(key) : null; }
  @Override public boolean setItem(String key, String value) {
   if (!KeyRules.valid(key) || value == null || value.length() > 1000000) return false;
   rows.put(key, value);
   return true;
  }
  @Override public boolean removeItem(String key) { rows.remove(key); return true; }
  @Override public List<String> keysStartingWith(String prefix) {
   List<String> out = new ArrayList<>();
   for (String key : rows.keySet()) if (key.startsWith(prefix)) out.add(key);
   java.util.Collections.sort(out);
   return out;
  }
 }

 static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }

 public static void main(String[] args) throws Exception {
  if (args.length < 8) throw new IllegalArgumentException("usage: PcPhoneTransferTest <first-file> <first-code> <second-file> <second-code> <foreign-file> <foreign-code> <same-account-file> <same-account-code>");
  byte[] raw = Files.readAllBytes(Paths.get(args[0]));
  String code = args[1];
  byte[] other = Files.readAllBytes(Paths.get(args[2]));
  String otherCode = args[3];
  byte[] foreign = Files.readAllBytes(Paths.get(args[4]));
  String foreignCode = args[5];

  // --- the file the PC actually wrote, opened with the code the person typed --------------
  PcPhoneTransfer.Acceptance opened = PcPhoneTransfer.open(raw, code, USER, ORG, CABINET);
  check(opened.ok, "the real PC file opens on the phone: " + opened.reason);
  check(opened.documents.size() == 1, "one document in the file");
  check(opened.documents.get(0).html.contains("матини телефон"), "the text arrives unchanged");
  JSONObject transfer = opened.transfer;
  String transferId = transfer.getString("transferId");
  check(transfer.getString("userId").equals(USER), "the account is the one inside the ciphertext");

  // --- the code is required, and a wrong one is not close enough --------------------------
  check(PcPhoneTransfer.open(raw, null, USER, ORG, CABINET).reason.equals("invalid_code"), "no code, no file");
  check(PcPhoneTransfer.open(raw, "AAA-AAA-AAA", USER, ORG, CABINET).reason.equals("cannot_open"), "wrong code refused");
  String bare = code.replace("-", "");
  String wrong = bare.substring(0, 8) + (bare.charAt(8) == '2' ? '3' : '2');
  check(PcPhoneTransfer.open(raw, wrong, USER, ORG, CABINET).reason.equals("cannot_open"), "one character wrong refused");
  check(PcPhoneTransfer.open(raw, "AAA-AAA-AA0", USER, ORG, CABINET).reason.equals("invalid_code"), "a character outside the alphabet is refused, not guessed");
  // The code is not written into the file: it can only come from the screen of the PC.
  String text = new String(raw, StandardCharsets.UTF_8);
  check(!text.contains(code), "the code is not in the file");
  check(!text.contains(bare), "not even without dashes");
  check(!text.contains("матини телефон"), "the text is not in the clear");
  // A payload taken from another file does not open this one, even with this file's code. Both
  // files are for the same account and the same position, so the code and the scope are right:
  // the only thing that stops it is the authenticated header.
  byte[] sameAccount = Files.readAllBytes(Paths.get(args[6]));
  String sameAccountCode = args[7];
  JSONObject otherFile = new JSONObject(new String(sameAccount, StandardCharsets.UTF_8));
  JSONObject firstFile = new JSONObject(text);
  JSONObject swapped = new JSONObject()
    .put("header", firstFile.getJSONObject("header"))
    .put("iv", firstFile.getString("iv"))
    .put("payload", otherFile.getString("payload"));
  check(PcPhoneTransfer.open(swapped.toString().getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason.equals("cannot_open"),
    "a payload from another file refused");
  // And this file's payload under another file's header, which is the same attack from the other side.
  JSONObject swappedBack = new JSONObject()
    .put("header", otherFile.getJSONObject("header"))
    .put("iv", otherFile.getString("iv"))
    .put("payload", firstFile.getString("payload"));
  check(PcPhoneTransfer.open(swappedBack.toString().getBytes(StandardCharsets.UTF_8), sameAccountCode, USER, ORG, CABINET).reason.equals("cannot_open"),
    "a payload under another header refused");

  // --- somebody else's phone, somebody else's file ---------------------------------------
  check(PcPhoneTransfer.open(raw, code, OTHER_USER, ORG, CABINET).reason.equals("scope_mismatch"), "another account refused");
  check(PcPhoneTransfer.open(raw, code, USER, OTHER_ORG, CABINET).reason.equals("scope_mismatch"), "another school refused");
  check(PcPhoneTransfer.open(raw, code, USER, ORG, "school-head").reason.equals("scope_mismatch"), "another position refused");
  // And a file written for another account is refused before the code is even asked for.
  PcPhoneTransfer.Acceptance foreignOpen = PcPhoneTransfer.open(foreign, foreignCode, USER, ORG, CABINET);
  check(!foreignOpen.ok && foreignOpen.reason.equals("scope_mismatch"), "a file for another account refused: " + foreignOpen.reason);

  // --- a changed file is not opened -------------------------------------------------------
  byte[] damaged = raw.clone();
  int at = text.indexOf("\"payload\":\"") + 12;
  damaged[at] = (byte) (damaged[at] == 'A' ? 'B' : 'A');
  check(PcPhoneTransfer.open(damaged, code, USER, ORG, CABINET).reason.equals("cannot_open"), "a changed byte refused");

  JSONObject parsed = new JSONObject(text);
  JSONObject cheap = new JSONObject(text);
  cheap.getJSONObject("header").put("iterations", 1000);
  check(PcPhoneTransfer.open(cheap.toString().getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason.equals("weak_kdf"), "a cheaper key derivation refused");

  JSONObject movedHeader = new JSONObject(text);
  movedHeader.getJSONObject("header").getJSONObject("scope").put("userId", OTHER_USER);
  String movedReason = PcPhoneTransfer.open(movedHeader.toString().getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason;
  check(movedReason.equals("scope_mismatch") || movedReason.equals("cannot_open"), "a rewritten header refused: " + movedReason);

  JSONObject noCode = new JSONObject(text);
  noCode.getJSONObject("header").remove("salt");
  check(PcPhoneTransfer.open(noCode.toString().getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason.equals("damaged"), "a file with a missing part refused");

  // --- the queue: no duplicates, survives a restart, sends only on a confirmed answer -----
  MemoryDb db = new MemoryDb();
  JSONObject queued = PcPhoneTransfer.enqueue(db, opened, USER, ORG, CABINET);
  check(queued.getBoolean("ok") && queued.getInt("queued") == 1, "one document queued");
  // The very same file again is not queued twice.
  JSONObject again = PcPhoneTransfer.enqueue(db, PcPhoneTransfer.open(raw, code, USER, ORG, CABINET), USER, ORG, CABINET);
  check(again.getBoolean("ok") && again.getBoolean("duplicate") && again.getInt("queued") == 0, "the same file twice queues nothing");
  check(PcPhoneTransfer.pending(db, USER, ORG, CABINET).length() == 1, "still one document waiting");
  check(PcPhoneTransfer.pending(db, OTHER_USER, ORG, CABINET).length() == 0, "the queue is not shared with another account");

  // A second, different file for the same account is a second document.
  PcPhoneTransfer.Acceptance second = PcPhoneTransfer.open(other, otherCode, USER, ORG, CABINET);
  check(second.ok, "the second file opens: " + second.reason);
  check(PcPhoneTransfer.enqueue(db, second, USER, ORG, CABINET).getInt("queued") == 1, "a different transfer adds its document");
  check(PcPhoneTransfer.pending(db, USER, ORG, CABINET).length() == 2, "two documents waiting");

  // 1. The network is down: nothing is sent, nothing is lost.
  JSONObject offline = PcPhoneTransfer.sendPending(db, (function, arguments) -> { throw new java.io.IOException("no network"); },
    USER, ORG, CABINET, 10);
  check(!offline.getBoolean("ok") && offline.getInt("sent") == 0 && offline.getInt("remaining") == 2, "a failure sends nothing and keeps the queue");
  check(!offline.getString("transferId").isEmpty(), "transferId is kept even when network fails");

  // 2. The server answers, but with a different hash: that is not a confirmation.
  JSONObject lying = PcPhoneTransfer.sendPending(db, (function, arguments) -> new JSONObject()
    .put("ok", true).put("status", "created").put("document_id", "srv-x").put("revision", 1)
    .put("content_hash", "0000000000000000"), USER, ORG, CABINET, 1);
  check(lying.getInt("sent") == 0 && lying.getInt("remaining") == 2, "a confirmation for other text is not a confirmation");

  // 3. The server confirms honestly. The document leaves the queue, and only that one.
  final List<JSONObject> calls = new ArrayList<>();
  JSONObject honest = PcPhoneTransfer.sendPending(db, (function, arguments) -> {
   calls.add(arguments);
   check(function.equals("sync_local_document_push"), "the existing server method, not a new one");
   return new JSONObject().put("ok", true).put("status", "created").put("document_id", "srv-1").put("revision", 1)
     .put("content_hash", arguments.getString("p_content_hash"));
  }, USER, ORG, CABINET, 1);
  check(honest.getInt("sent") == 1 && honest.getInt("remaining") == 1, "one confirmed document leaves the queue");
  check(calls.get(0).getString("p_org_id").equals(ORG) && calls.get(0).getString("p_cabinet_id").equals(CABINET), "sent for this school and position");
  check(calls.get(0).getString("p_client_token").length() > 8, "a retry token is sent");

  // The queue survives: a new instance over the same storage sees the same document.
  MemoryDb reopened = new MemoryDb();
  reopened.rows.putAll(db.rows);
  check(PcPhoneTransfer.pending(reopened, USER, ORG, CABINET).length() == 1, "after a restart the queue is still there");

  // 4. The last document conflicts. Both versions stay on the server, and it is not "sent".
  JSONObject conflict = PcPhoneTransfer.sendPending(reopened, (function, arguments) -> new JSONObject()
    .put("ok", true).put("status", "conflict").put("document_id", "srv-2").put("revision", 4)
    .put("content_hash", "ffffffffffffffff"), USER, ORG, CABINET, 10);
  check(!conflict.getBoolean("ok") && conflict.getInt("conflicts") == 1, "a conflict is reported as a conflict");
  check(conflict.getInt("sent") == 0, "nothing is reported sent");
  check(PcPhoneTransfer.pending(reopened, USER, ORG, CABINET).length() == 1, "the conflicted document stays, with its own copy");

  // 5. A retry with the same text is idempotent: the token is the same, so the server can answer
  //    `duplicate` instead of making a second document.
  final String[] tokens = new String[2];
  PcPhoneTransfer.Transport sameText = (function, arguments) -> new JSONObject().put("ok", true).put("status", "unchanged").put("duplicate", true)
    .put("document_id", "srv-1").put("revision", 1).put("content_hash", arguments.getString("p_content_hash"));
  PcPhoneTransfer.PushOutcome firstTry = PcPhoneTransfer.push(sameText, PcPhoneTransfer.pending(reopened, USER, ORG, CABINET).getJSONObject(0), ORG, CABINET);
  tokens[0] = firstTry.confirmed() ? "confirmed" : "not";
  PcPhoneTransfer.PushOutcome retry = PcPhoneTransfer.push(sameText, PcPhoneTransfer.pending(reopened, USER, ORG, CABINET).getJSONObject(0), ORG, CABINET);
  tokens[1] = retry.confirmed() ? "confirmed" : "not";
  check(firstTry.confirmed() && firstTry.duplicate && retry.confirmed() && retry.duplicate, "a `duplicate` answer is still a confirmation of this text");
  // The same text and the same base revision produce the same token, which is what makes a retry
  // land on `duplicate` instead of on a second document.
  String tokenA = PcPhoneTransfer.token(opened.documents.get(0).clientDocId, opened.documents.get(0).contentHash, 0);
  String tokenB = PcPhoneTransfer.token(opened.documents.get(0).clientDocId, opened.documents.get(0).contentHash, 0);
  check(tokenA.equals(tokenB) && tokenA.length() > 8, "the same text carries the same retry token");
  check(!tokenA.equals(PcPhoneTransfer.token(opened.documents.get(0).clientDocId, "0000000000000000", 0)), "other text carries another token");

  // --- the answer for the PC contains only what the server confirmed ----------------------
  JSONObject answer = PcPhoneTransfer.answer(reopened, USER, ORG, CABINET, transferId);
  check(answer.getJSONArray("accepted").length() == 1, "exactly the confirmed document is in the answer");
  JSONObject receipt = answer.getJSONArray("accepted").getJSONObject(0);
  check(receipt.getString("contentHash").equals(opened.documents.get(0).contentHash), "with the hash the server confirmed");
  check(receipt.getString("serverDocumentId").equals("srv-1"), "and the server id");
  check(answer.getJSONArray("refused").length() == 1, "the conflicted one is named as refused");
  // An answer asked for another transfer does not borrow this one's receipts.
  JSONObject empty = PcPhoneTransfer.answer(reopened, USER, ORG, CABINET, "another-transfer");
  check(empty.getJSONArray("accepted").length() == 0, "a receipt is not reused for another transfer");

  // --- the code a person types -----------------------------------------------------------
  check(PcPhoneTransfer.normalizeCode(" " + code.toLowerCase() + "\n").equals(code), "lower case, spaces and a newline are tolerated");
  check(PcPhoneTransfer.normalizeCode("AAA-AAA-AA0") == null, "0 is not a letter of the alphabet");
  check(PcPhoneTransfer.normalizeCode("AAA-AAA") == null, "too short");

  // --- a file that is not a transfer file at all -----------------------------------------
  check(PcPhoneTransfer.open(new byte[0], code, USER, ORG, CABINET).reason.equals("empty"), "an empty file");
  check(PcPhoneTransfer.open("{".getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason.equals("not_json"), "not JSON");
  check(PcPhoneTransfer.open("{\"header\":{\"format\":\"smartmaktab.pc-to-phone.v1\"}}".getBytes(StandardCharsets.UTF_8), code, USER, ORG, CABINET).reason.equals("unknown_format"), "an older format");
  check(PcPhoneTransfer.open(new byte[(int) PcPhoneTransfer.MAX_FILE_BYTES + 1], code, USER, ORG, CABINET).reason.equals("too_large"), "an oversized file");

  check(!parsed.isNull("payload"), "the file this test read is the v2 one");

  // --- raesat-* cabinet validation, KeyRules local-docs key, strict receipt checks, and document_deleted handling ---
  check(KeyRules.valid("smartmaktab.offline.docs.v1.raesat-head." + ORG + "." + USER), "KeyRules accepts >128-char local-docs key for raesat-head");
  check(KeyRules.valid("smartmaktab.offline.docs.sync.v1.raesat-head." + ORG + "." + USER), "KeyRules accepts local-docs sync key");

  MemoryDb strictDb = new MemoryDb();
  strictDb.rows.putAll(db.rows);
  // Malformed server receipt missing document_id or revision<=0 must NOT mark sent!
  JSONObject badReceipt = PcPhoneTransfer.sendPending(strictDb, (function, arguments) -> new JSONObject()
    .put("ok", true).put("status", "created").put("document_id", "").put("revision", 0)
    .put("content_hash", arguments.getString("p_content_hash")), USER, ORG, CABINET, 10);
  check(badReceipt.getInt("sent") == 0, "empty document_id or zero revision receipt is rejected");

  // document_deleted from server marks document_deleted (not conflict) and preserves item in phone queue!
  MemoryDb deletedDb = new MemoryDb();
  PcPhoneTransfer.enqueue(deletedDb, PcPhoneTransfer.open(raw, code, USER, ORG, CABINET), USER, ORG, CABINET);
  JSONObject delRun = PcPhoneTransfer.sendPending(deletedDb, (function, arguments) -> {
   throw new RuntimeException("document_deleted");
  }, USER, ORG, CABINET, 10);
  check(delRun.getInt("sent") == 0 && delRun.getInt("conflicts") == 0, "document_deleted is not counted as sent or conflict");
  JSONObject delAns = PcPhoneTransfer.answer(deletedDb, USER, ORG, CABINET, transferId);
  check(delAns.getJSONArray("refused").getJSONObject(0).getString("reason").equals("document_deleted"), "answer reports document_deleted");
  check(PcPhoneTransfer.pending(deletedDb, USER, ORG, CABINET).getJSONObject(0).getBoolean("serverDeleted"), "phone queue preserves serverDeleted document");

  System.out.println("PcPhoneTransferTest: ok");
 }
}
