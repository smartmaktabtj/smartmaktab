package tj.smartmaktab.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Receiving a SmartMaktab transfer file from a PC, checking it, and sending its documents to the
 * account — deliberately split so that being sure about the file never depends on the network,
 * and sending never depends on the file being readable a second time.
 *
 * <pre>
 *   accept(file, typedCode)  → the file is opened (AES-256-GCM), the scope is checked against the
 *                              account on this phone, and the documents are put into a queue that
 *                              lives in SQLite. Nothing is sent here.
 *   send(account)            → one document at a time through sync_local_document_push, with the
 *                              server-side method that already exists; a failure leaves the
 *                              document in the queue, a success is only recorded after the
 *                              server answered.
 *   answer(confirmed)        → the reply for the PC, built only from what the server confirmed.
 * </pre>
 *
 * The rules this class enforces, because each one is a way the transfer could otherwise lie:
 *
 * <ul>
 *   <li>the file must be the expected format, with a real key-derivation cost; a file that asks
 *       for a cheaper one is refused instead of being opened;</li>
 *   <li>the code is never stored: the key is derived, used, and forgotten;</li>
 *   <li>the scope has to match the account signed in on this phone — the transfer id, the
 *       account, the school and the position are all part of it;</li>
 *   <li>the same transfer received twice does not double the queue;</li>
 *   <li>a document is marked sent only after the server confirmed it, and the confirmation
 *       carries the text hash — if the queue somehow holds a different text, it is not marked;</li>
 *   <li>a conflict is not a failure: the server keeps both versions, and the queue records that a
 *       person still has to choose, so the PC is not told the document is simply "sent".</li>
 * </ul>
 */
final class PcPhoneTransfer {

 // ---------------------------------------------------------------------------------------
 // The transfer file, on the phone
 // ---------------------------------------------------------------------------------------

 static final String FORMAT = "smartmaktab.pc-to-phone.v2";
 static final String ANSWER_FORMAT = "smartmaktab.phone-to-pc.v1";
 static final int VERSION = 2;
 static final int MIN_ITERATIONS = 120000;
 static final int MAX_ITERATIONS = 2000000;
 static final int CODE_LENGTH = 9;
 static final String CODE_ALPHABET = "23456789ABCDEFGHIJKMNPQRSTUVWXYZ";
 static final long MAX_FILE_BYTES = 12L * 1024L * 1024L;
 static final long MAX_DOCUMENT_CHARS = 8000000L;
 static final int MAX_DOCUMENTS = 2000;
 static final long MAX_ANSWER_BYTES = 4L * 1024L * 1024L;

 private static final Pattern UUID = Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$");
 private static final Pattern CABINET = Pattern.compile("^(school|office|raesat)-[a-z0-9-]{2,80}$");
 // The same shape the server accepts (lower-case hex), so a file that cannot be sent is refused
 // when it is read rather than after the person waited for a network round trip.
 private static final Pattern HASH = Pattern.compile("^[a-f0-9]{16,64}$");

 /** What a caller gets from {@link #accept}. `reason` is a short, stable code, never a sentence. */
 static final class Acceptance {
  final boolean ok; final String reason; final JSONObject transfer; final List<String> warnings;
  final List<IncomingDocument> documents;
  Acceptance(boolean ok, String reason, JSONObject transfer, List<String> warnings, List<IncomingDocument> documents) {
   this.ok = ok; this.reason = reason; this.transfer = transfer; this.warnings = warnings == null ? Collections.emptyList() : warnings;
   this.documents = documents == null ? Collections.emptyList() : Collections.unmodifiableList(documents);
  }
  static Acceptance fail(String reason) { return new Acceptance(false, reason, null, null, null); }
  JSONObject toJson() throws Exception {
   JSONObject out = new JSONObject().put("ok", ok).put("reason", reason == null ? "" : reason).put("documents", documents.size());
   if (transfer != null) out.put("transfer", transfer);
   if (!warnings.isEmpty()) out.put("warnings", new JSONArray(warnings));
   return out;
  }
 }

 /** One document read out of a file. The text stays in the queue until the server confirms it. */
 static final class IncomingDocument {
  final String clientDocId, title, html, contentHash; final int revision, baseRevision;
  IncomingDocument(String clientDocId, String title, String html, String contentHash, int revision) {
   this(clientDocId, title, html, contentHash, revision, 0);
  }
  IncomingDocument(String clientDocId, String title, String html, String contentHash, int revision, int baseRevision) {
   this.clientDocId = clientDocId; this.title = title; this.html = html; this.contentHash = contentHash;
   this.revision = revision; this.baseRevision = Math.max(0, baseRevision);
  }
  JSONObject toJson() throws Exception {
   return new JSONObject().put("clientDocId", clientDocId).put("title", title).put("html", html)
     .put("contentHash", contentHash).put("revision", revision).put("baseRevision", baseRevision);
  }
  static IncomingDocument from(JSONObject value) {
   return new IncomingDocument(value.optString("clientDocId"), value.optString("title", ""),
     value.optString("html", ""), value.optString("contentHash", ""), value.optInt("revision", 0),
     Math.max(0, value.optInt("baseRevision", 0)));
  }
 }

 // ---------------------------------------------------------------------------------------
 // Reading the file (no network, no storage of the code)
 // ---------------------------------------------------------------------------------------

 /** A typed code, or null if it cannot be a code at all. Anything outside the alphabet is refused. */
 static String normalizeCode(String input) {
  if (input == null) return null;
  String cleaned = input.toUpperCase(Locale.ROOT).replaceAll("[^0-9A-Z]", "");
  if (cleaned.length() != CODE_LENGTH) return null;
  for (int i = 0; i < cleaned.length(); i++) if (CODE_ALPHABET.indexOf(cleaned.charAt(i)) < 0) return null;
  return cleaned.substring(0, 3) + "-" + cleaned.substring(3, 6) + "-" + cleaned.substring(6);
 }

 /**
  * Opens a transfer file. Every check happens before a single document is returned, and the
  * phone's account is compared with the scope inside the encrypted part (not only with the plain
  * header, which anybody could have written).
  */
 static Acceptance open(byte[] raw, String typedCode, String accountUserId, String accountOrganizationId, String accountCabinetId) {
  if (raw == null || raw.length == 0) return Acceptance.fail("empty");
  if (raw.length > MAX_FILE_BYTES) return Acceptance.fail("too_large");
  JSONObject file;
  try {
   file = new JSONObject(new String(raw, StandardCharsets.UTF_8));
  } catch (Exception error) {
   return Acceptance.fail("not_json");
  }
  JSONObject header = file.optJSONObject("header");
  if (header == null) return Acceptance.fail("unknown_format");
  if (!FORMAT.equals(header.optString("format"))) return Acceptance.fail("unknown_format");
  if (header.optInt("version", -1) != VERSION) return Acceptance.fail("unknown_version");
  if (!"AES-256-GCM".equals(header.optString("cipher")) || !"PBKDF2-HMAC-SHA256".equals(header.optString("kdf"))) {
   return Acceptance.fail("unsupported_cipher");
  }
  int iterations = header.optInt("iterations", 0);
  // A file that asks for a weaker derivation would be easier to open if it were stolen, so it is
  // refused rather than opened. The real PC writes 210 000.
  if (iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) return Acceptance.fail("weak_kdf");
  JSONObject scope = header.optJSONObject("scope");
  if (!validScope(scope)) return Acceptance.fail("invalid_scope");
  if (!validScope(accountUserId, accountOrganizationId, accountCabinetId)) return Acceptance.fail("no_account");
  // An early refusal for a file meant for somebody else: the code is not even asked for.
  if (!sameScope(scope, accountUserId, accountOrganizationId, accountCabinetId)) return Acceptance.fail("scope_mismatch");

  String code = normalizeCode(typedCode);
  if (code == null) return Acceptance.fail("invalid_code");

  byte[] salt, iv, payload;
  try {
   salt = android.util.Base64.decode(header.getString("salt"), android.util.Base64.NO_WRAP);
   iv = android.util.Base64.decode(file.getString("iv"), android.util.Base64.NO_WRAP);
   payload = android.util.Base64.decode(file.getString("payload"), android.util.Base64.NO_WRAP);
  } catch (Exception error) {
   return Acceptance.fail("damaged");
  }
  if (salt.length < 16 || iv.length != 12 || payload.length < 17) return Acceptance.fail("damaged");

  byte[] plaintext;
  byte[] key = null;
  try {
   key = deriveKey(code, salt, iterations);
   Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
   cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
   // The header is authenticated but not encrypted: editing the scope, the cost or the salt makes
   // this fail instead of quietly opening something else.
   cipher.updateAAD(headerBytes(header));
   plaintext = cipher.doFinal(payload);
  } catch (Exception error) {
   // A wrong code and a changed byte are deliberately the same answer: neither may become "here
   // are the documents".
   return Acceptance.fail("cannot_open");
  } finally {
   // The key exists only for as long as it is used, including when decryption failed.
   if (key != null) java.util.Arrays.fill(key, (byte) 0);
  }

  JSONObject inside;
  try {
   inside = new JSONObject(new String(plaintext, StandardCharsets.UTF_8));
  } catch (Exception error) {
   return Acceptance.fail("damaged");
  } finally {
   java.util.Arrays.fill(plaintext, (byte) 0);
  }
  JSONObject innerScope = inside.optJSONObject("scope");
  if (!validScope(innerScope)) return Acceptance.fail("invalid_scope");
  // The header and the encrypted part disagree: the file was rebuilt from pieces.
  if (!sameScope(innerScope, scope)) return Acceptance.fail("scope_mismatch");
  // And the authoritative scope has to be the account on this phone.
  if (!sameScope(innerScope, accountUserId, accountOrganizationId, accountCabinetId)) return Acceptance.fail("scope_mismatch");

  JSONArray documents = inside.optJSONArray("documents");
  if (documents == null || documents.length() == 0) return Acceptance.fail("no_documents");
  if (documents.length() > MAX_DOCUMENTS) return Acceptance.fail("too_many_documents");
  List<IncomingDocument> accepted = new ArrayList<>();
  Set<String> seen = new HashSet<>();
  long totalChars = 0;
  for (int i = 0; i < documents.length(); i++) {
   JSONObject doc = documents.optJSONObject(i);
   if (doc == null) return Acceptance.fail("invalid_document");
   String clientDocId = doc.optString("clientDocId", "");
   String html = doc.optString("html");
   String hash = doc.optString("contentHash", "");
   if (clientDocId.isEmpty() || clientDocId.length() > 120) return Acceptance.fail("invalid_document");
   if (html == null || html.length() > MAX_DOCUMENT_CHARS) return Acceptance.fail("document_too_large");
   if (!HASH.matcher(hash).matches()) return Acceptance.fail("invalid_hash");
   // Two documents with one id inside one file is a broken file, not a merge question.
   if (!seen.add(clientDocId)) return Acceptance.fail("duplicate_document_id");
   totalChars += html.length();
   if (totalChars > 4 * MAX_DOCUMENT_CHARS) return Acceptance.fail("too_large");
   accepted.add(new IncomingDocument(clientDocId, trim(doc.optString("title", ""), 180), html, hash,
     doc.optInt("revision", 0), Math.max(0, doc.optInt("baseRevision", 0))));
  }

  try {
   JSONObject transfer = new JSONObject()
     .put("transferId", header.optString("transferId", ""))
     .put("createdAt", header.optLong("createdAt", 0L))
     .put("deviceLabel", trim(inside.optString("deviceLabel", ""), 120))
     .put("userId", innerScope.getString("userId"))
     .put("organizationId", innerScope.getString("organizationId"))
     .put("cabinetId", innerScope.getString("cabinetId"))
     .put("documents", accepted.size());
   return new Acceptance(true, null, transfer, null, accepted);
  } catch (Exception error) {
   return Acceptance.fail("damaged");
  }
 }

 private static boolean validScope(JSONObject scope) {
  if (scope == null) return false;
  String userId = scope.optString("userId", ""), orgId = scope.optString("organizationId", ""), cabinet = scope.optString("cabinetId", "");
  return validScope(userId, orgId, cabinet);
 }

 private static boolean validScope(String userId, String organizationId, String cabinetId) {
  return userId != null && UUID.matcher(userId).matches()
    && organizationId != null && UUID.matcher(organizationId).matches()
    && cabinetId != null && CABINET.matcher(cabinetId).matches();
 }

 private static boolean sameScope(JSONObject a, String userId, String organizationId, String cabinetId) {
  return a != null && userId.equals(a.optString("userId")) && organizationId.equals(a.optString("organizationId"))
    && cabinetId.equals(a.optString("cabinetId"));
 }

 private static boolean sameScope(JSONObject a, JSONObject b) {
  return a != null && b != null && a.optString("userId").equals(b.optString("userId"))
    && a.optString("organizationId").equals(b.optString("organizationId"))
    && a.optString("cabinetId").equals(b.optString("cabinetId"));
 }

 /** Exactly the bytes the PC authenticated: same fields, same order, same separator. */
 static byte[] headerBytes(JSONObject header) throws Exception {
  JSONObject scope = header.getJSONObject("scope");
  String joined = header.getString("format") + "\n" + header.getInt("version") + "\n" + header.getString("cipher") + "\n"
    + header.getString("kdf") + "\n" + header.getInt("iterations") + "\n" + header.getString("salt") + "\n"
    + header.getString("transferId") + "\n" + header.getLong("createdAt") + "\n"
    + scope.getString("userId") + "\n" + scope.getString("organizationId") + "\n" + scope.getString("cabinetId");
  return joined.getBytes(StandardCharsets.UTF_8);
 }

 private static byte[] deriveKey(String code, byte[] salt, int iterations) throws Exception {
  PBEKeySpec spec = new PBEKeySpec(code.toCharArray(), salt, iterations, 256);
  try {
   SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
   return factory.generateSecret(spec).getEncoded();
  } finally {
   spec.clearPassword();
  }
 }

 private static String trim(String value, int max) {
  if (value == null) return "";
  String clean = value.trim();
  return clean.length() <= max ? clean : clean.substring(0, max);
 }

 // ---------------------------------------------------------------------------------------
 // The queue, in SQLite, so closing the application loses nothing
 // ---------------------------------------------------------------------------------------

 /**
  * The four operations the queue needs from the store, and nothing else. On the phone this is
  * {@link SmartMaktabDb} (a flat SQLite table); in the JVM test it is a map. Narrowing it to these
  * four is what makes the queue testable without a device, and it also keeps the transfer code
  * from touching anything else in the store.
  */
 interface Store {
  String getItem(String key);
  boolean setItem(String key, String value);
  boolean removeItem(String key);
  List<String> keysStartingWith(String prefix);
 }

 static final String PREFIX = "smartmaktab.phone.queue.1.";
 static final String PENDING_PREFIX = PREFIX + "pending.";
 static final String SENT_PREFIX = PREFIX + "sent.";
 static final String TRANSFER_PREFIX = PREFIX + "transfer.";
 static final String CONFIRMED_PREFIX = PREFIX + "confirmed.";

 private PcPhoneTransfer() {}

 static String slot(String userId, String organizationId, String cabinetId, String clientDocId) {
  return PENDING_PREFIX + organizationId + "." + cabinetId + "." + userId + "." + clientDocId;
 }

 static String transferSlot(String userId, String organizationId, String cabinetId, String transferId) {
  return TRANSFER_PREFIX + organizationId + "." + cabinetId + "." + userId + "." + transferId;
 }

 static String sentSlot(String userId, String organizationId, String cabinetId, String transferId, String clientDocId) {
  return SENT_PREFIX + organizationId + "." + cabinetId + "." + userId + "." + transferId + "." + clientDocId;
 }

 /** The keys of one scope that match a prefix, in a stable order. */
 static List<String> keys(Store db, String prefix, String userId, String organizationId, String cabinetId) {
  List<String> out = new ArrayList<>();
  if (db == null || prefix == null) return out;
  String marker = prefix + organizationId + "." + cabinetId + "." + userId;
  for (String key : db.keysStartingWith(prefix + organizationId + "." + cabinetId + "." + userId)) {
   if (key.equals(marker) || key.startsWith(marker + ".")) out.add(key);
  }
  Collections.sort(out);
  return out;
 }

 // ---------------------------------------------------------------------------------------
 // Speaking to the server
 // ---------------------------------------------------------------------------------------

 /** The one HTTP exchange the phone needs, so the queue can be tested without a network. */
 interface Transport {
  /**
   * @return the parsed answer, or throws: anything that is not a complete answer is a failure,
   *        not an empty success.
   */
  JSONObject rpc(String function, JSONObject args) throws Exception;
 }

 /** What the server said about one document, as far as it can be trusted. */
 static final class PushOutcome {
  // The statuses the server answers with, named where they are used.
  static final String CREATED = "created", UPDATED = "updated", UNCHANGED = "unchanged", CONFLICT = "conflict", DELETED = "deleted";
  final boolean ok; final String status; final String reason; final String serverDocumentId; final String contentHash; final int revision; final boolean duplicate;
  PushOutcome(boolean ok, String status, String reason, String serverDocumentId, String contentHash, int revision, boolean duplicate) {
   this.ok = ok; this.status = status; this.reason = reason; this.serverDocumentId = serverDocumentId;
   this.contentHash = contentHash; this.revision = revision; this.duplicate = duplicate;
  }
  /** A confirmed document: the server holds this exact text. */
  boolean confirmed() { return ok && contentHash != null && serverDocumentId != null && !serverDocumentId.isEmpty() && revision >= 1 && (CREATED.equals(status) || UPDATED.equals(status) || UNCHANGED.equals(status)); }
  boolean conflicted() { return ok && CONFLICT.equals(status); }
  boolean deleted() { return ok && DELETED.equals(status); }
 }

 private static PushOutcome recoverLostConflict(Transport transport, String clientDocId, String contentHash, String title, String organizationId, String cabinetId) {
  try {
   JSONObject listArgs = new JSONObject().put("p_org_id", organizationId).put("p_cabinet_id", cabinetId).put("p_include_html", false);
   JSONObject listed = transport.rpc("sync_local_document_list", listArgs);
   JSONArray docs = listed == null || !listed.optBoolean("ok", false) ? null : listed.optJSONArray("documents");
   if (docs != null) {
    for (int i = 0; i < docs.length(); i++) {
     JSONObject row = docs.optJSONObject(i);
     if (row == null || !clientDocId.equals(row.optString("client_doc_id", ""))) continue;
     String cHash = row.optString("conflict_hash", "");
     boolean titleMatches = !row.has("conflict_title") || row.isNull("conflict_title")
       ? title.equals(row.optString("title", ""))
       : title.equals(row.optString("conflict_title", ""));
     if (!cHash.isEmpty() && cHash.equalsIgnoreCase(contentHash) && titleMatches) {
      return new PushOutcome(true, PushOutcome.CONFLICT, "conflict", row.optString("document_id", null), row.optString("content_hash", null), row.optInt("revision", 0), false);
     }
    }
   }
  } catch (Exception ignored) {
  }
  return new PushOutcome(false, "conflict_pending", "document_conflict_pending", null, null, 0, false);
 }

 /**
  * One push. Nothing here decides success by itself: the answer has to say `ok: true`, and a
  * document is only confirmed when the server's hash is the text that was sent.
  */
 static PushOutcome push(Transport transport, JSONObject item, String organizationId, String cabinetId) {
  String clientDocId = item.optString("clientDocId");
  String contentHash = item.optString("contentHash");
  String title = item.optString("title", "");
  int base = Math.max(0, item.optInt("baseRevision", 0));
  JSONObject args = new JSONObject();
  try {
   args.put("p_client_doc_id", clientDocId)
     .put("p_org_id", organizationId)
     .put("p_cabinet_id", cabinetId)
     .put("p_title", title)
     .put("p_html", item.optString("html", ""))
     .put("p_content_hash", contentHash)
     .put("p_base_revision", base)
     .put("p_client_token", token(clientDocId, contentHash, base, title));
  } catch (Exception error) {
   return new PushOutcome(false, "error", "bad_request", null, null, 0, false);
  }
  JSONObject answer;
  try {
   answer = transport.rpc("sync_local_document_push", args);
  } catch (Exception error) {
   String errMsg = reasonOf(error);
   if (errMsg.contains("document_conflict_pending")) {
    return recoverLostConflict(transport, clientDocId, contentHash, title, organizationId, cabinetId);
   }
   if (errMsg.contains("document_deleted")) {
    return new PushOutcome(true, PushOutcome.DELETED, "document_deleted", null, null, 0, false);
   }
   // No answer is a failure. The document stays in the queue and is tried again later.
   return new PushOutcome(false, "network_error", errMsg, null, null, 0, false);
  }
  if (answer == null || !answer.optBoolean("ok", false)) {
   String msg = answer == null ? "refused" : answer.optString("message", answer.optString("status", "refused"));
   if (msg.contains("document_conflict_pending")) {
    return recoverLostConflict(transport, clientDocId, contentHash, title, organizationId, cabinetId);
   }
   if (msg.contains("document_deleted")) {
    return new PushOutcome(true, PushOutcome.DELETED, "document_deleted", null, null, 0, false);
   }
   return new PushOutcome(false, answer == null ? "refused" : answer.optString("status", "refused"),
     msg, null, null, 0, false);
  }
  String status = answer.optString("status", "");
  String serverHash = answer.optString("content_hash", null);
  if (PushOutcome.CONFLICT.equals(status)) {
   // The server kept its own text and kept ours beside it. Not sent, and not lost: a person
   // chooses on the PC or on the phone, and until then the queue remembers a conflict.
   return new PushOutcome(true, PushOutcome.CONFLICT, "conflict", answer.optString("document_id", null), serverHash, answer.optInt("revision", 0), false);
  }
  if (PushOutcome.CREATED.equals(status) || PushOutcome.UPDATED.equals(status) || PushOutcome.UNCHANGED.equals(status)) {
   String serverDocId = answer.optString("document_id", null);
   int serverRevision = answer.optInt("revision", 0);
   if (serverDocId == null || serverDocId.isEmpty() || serverRevision < 1) {
    return new PushOutcome(false, "invalid_receipt", "invalid_server_receipt", serverDocId, serverHash, serverRevision, answer.optBoolean("duplicate", false));
   }
   // The hash is the check that the confirmed text is the text that was queued.
   if (serverHash == null || !serverHash.equalsIgnoreCase(contentHash)) {
    return new PushOutcome(false, "hash_mismatch", "server_hash_differs", serverDocId, serverHash, serverRevision, answer.optBoolean("duplicate", false));
   }
   if (answer.has("title") && !answer.isNull("title") && !title.equals(answer.optString("title", ""))) {
    return new PushOutcome(false, "title_mismatch", "server_title_differs", serverDocId, serverHash, serverRevision, answer.optBoolean("duplicate", false));
   }
   return new PushOutcome(true, status, null, serverDocId, serverHash, serverRevision, answer.optBoolean("duplicate", false));
  }
  return new PushOutcome(false, status.isEmpty() ? "refused" : status, "unexpected_status", null, null, 0, false);
 }

 /**
  * The token that makes a retry idempotent: the document, the text, the base revision, and
  * (when non-empty) the title. Matches `syncTokenFor` on the PC.
  */
 static String token(String clientDocId, String contentHash, int baseRevision) {
  return token(clientDocId, contentHash, baseRevision, "");
 }

 static String token(String clientDocId, String contentHash, int baseRevision, String title) {
  String titlePart = (title == null || title.isEmpty()) ? "" : "|" + title;
  String seed = clientDocId + "|" + contentHash + "|" + baseRevision + titlePart;
  long h1 = 0x811c9dc5L, h2 = 0x01000193L;
  for (int i = 0; i < seed.length(); i++) {
   // The seed is UTF-16 in Java and UTF-16 in JavaScript, so one code point here is one char
   // there. The multiplications are done in 32 bits, exactly like Math.imul.
   int code = seed.charAt(i);
   h1 = ((h1 ^ code) * 0x01000193L) & 0xffffffffL;
   h2 = ((h2 + (long) code * 31L) * 0x85ebca6bL) & 0xffffffffL;
  }
  return "t" + pad(h1) + pad(h2) + Long.toHexString(seed.length());
 }

 private static String pad(long value) {
  String hex = Long.toHexString(value & 0xffffffffL);
  StringBuilder out = new StringBuilder();
  for (int i = hex.length(); i < 8; i++) out.append('0');
  return out.append(hex).toString();
 }

 // ---------------------------------------------------------------------------------------
 // The queue, as the application uses it
 // ---------------------------------------------------------------------------------------

 /** Puts the documents of an opened file into the queue of this account. Idempotent per transfer. */
 static JSONObject enqueue(Store db, Acceptance acceptance, String userId, String organizationId, String cabinetId) throws Exception {
  if (db == null || acceptance == null || !acceptance.ok) {
   return new JSONObject().put("ok", false).put("reason", acceptance == null ? "empty" : acceptance.reason);
  }
  List<IncomingDocument> documents = acceptance.documents;
  if (documents.isEmpty()) return new JSONObject().put("ok", false).put("reason", "no_documents");
  JSONObject transfer = acceptance.transfer;
  String transferId = transfer == null ? "" : transfer.optString("transferId", "");
  String marker = transferSlot(userId, organizationId, cabinetId, transferId);
  if (db.getItem(marker) != null) {
   // The same file was already received. Nothing is queued twice, and the answer says so.
   return new JSONObject().put("ok", true).put("duplicate", true).put("queued", 0).put("transferId", transferId);
  }
  for (IncomingDocument document : documents) {
   String slot = slot(userId, organizationId, cabinetId, document.clientDocId);
   String priorRaw = db.getItem(slot);
   if (priorRaw != null) {
    try {
     JSONObject prior = new JSONObject(priorRaw);
     if (prior.optBoolean("conflict", false) || prior.optBoolean("serverDeleted", false)) {
      return new JSONObject().put("ok", false).put("reason", "conflict_pending").put("clientDocId", document.clientDocId);
     }
    } catch (Exception ignored) {
    }
   }
  }
  int queued = 0;
  for (IncomingDocument document : documents) {
   String slot = slot(userId, organizationId, cabinetId, document.clientDocId);
   JSONObject item = document.toJson().put("baseRevision", document.baseRevision).put("transferId", transferId).put("confirmed", false).put("attempts", 0);
   db.setItem(slot, item.toString());
   queued++;
  }
  db.setItem(marker, new JSONObject().put("transferId", transferId).put("at", System.currentTimeMillis()).put("documents", queued).toString());
  return new JSONObject().put("ok", true).put("duplicate", false).put("queued", queued).put("transferId", transferId);
 }

 /** What is still waiting for this account. */
 static JSONArray pending(Store db, String userId, String organizationId, String cabinetId) throws Exception {
  JSONArray out = new JSONArray();
  for (String key : keys(db, PENDING_PREFIX, userId, organizationId, cabinetId)) {
   String raw = db.getItem(key);
   if (raw == null) continue;
   try {
    JSONObject item = new JSONObject(raw);
    item.put("slot", key);
    out.put(item);
   } catch (Exception ignored) {
    // A row that cannot be read is not deleted: it is left for a person, not silently dropped.
   }
  }
  return out;
 }

 /**
  * Sends what is waiting, one document at a time. A refusal on one document does not stop the
  * others, and a document leaves the queue only after the server confirmed its text.
  */
 static JSONObject sendPending(Store db, Transport transport, String userId, String organizationId, String cabinetId, int limit) throws Exception {
  JSONArray waiting = pending(db, userId, organizationId, cabinetId);
  int sent = 0, failed = 0, conflicts = 0;
  JSONArray results = new JSONArray();
  // What the answer file for the computer is built from: only confirmed documents and only real
  // conflicts. Nothing else goes back.
  JSONArray receipts = new JSONArray();
  JSONArray refusals = new JSONArray();
  String lastError = null;
  String transferId = null;
  int attempt = 0;
  for (int i = 0; i < waiting.length() && attempt < Math.max(1, limit); i++) {
   JSONObject item = waiting.getJSONObject(i);
   if ((transferId == null || transferId.isEmpty()) && !item.optString("transferId").isEmpty()) {
    transferId = item.optString("transferId");
   }
   if (item.optBoolean("conflict", false)) {
    refusals.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "conflict"));
    conflicts++;
    continue;
   }
   if (item.optBoolean("serverDeleted", false)) {
    refusals.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "document_deleted"));
    failed++;
    continue;
   }
   attempt++;
   PushOutcome outcome = push(transport, item, organizationId, cabinetId);
   JSONObject row = new JSONObject().put("clientDocId", item.optString("clientDocId")).put("status", outcome.status);
   if (outcome.confirmed()) {
    // Confirmed: the text in the queue is the text in the account. It leaves the queue, and the
    // confirmation is recorded for the reply to the PC.
    db.removeItem(item.getString("slot"));
    JSONObject confirmed = new JSONObject()
      .put("clientDocId", item.optString("clientDocId"))
      .put("serverDocumentId", outcome.serverDocumentId)
      .put("revision", outcome.revision)
      .put("contentHash", outcome.contentHash)
      .put("title", item.optString("title", ""));
    db.setItem(sentSlot(userId, organizationId, cabinetId, item.optString("transferId"), item.optString("clientDocId")), confirmed.toString());
    receipts.put(confirmed);
    if (transferId == null) transferId = item.optString("transferId");
    sent++;
    row.put("ok", true).put("duplicate", outcome.duplicate);
   } else if (outcome.conflicted()) {
    // Both versions are on the server. Kept in the queue, marked, waiting for a person.
    item.put("conflict", true).put("conflictRevision", outcome.revision).put("conflictAt", System.currentTimeMillis());
    String slot = item.getString("slot");
    item.remove("slot");
    db.setItem(slot, item.toString());
    if (transferId == null) transferId = item.optString("transferId");
    refusals.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "conflict"));
    conflicts++;
    row.put("ok", false).put("reason", "conflict");
   } else if (outcome.deleted()) {
    item.put("serverDeleted", true).put("deletedAt", System.currentTimeMillis());
    String slot = item.getString("slot");
    item.remove("slot");
    db.setItem(slot, item.toString());
    if (transferId == null) transferId = item.optString("transferId");
    refusals.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "document_deleted"));
    failed++;
    lastError = "document_deleted";
    row.put("ok", false).put("reason", "document_deleted");
   } else {
    item.put("attempts", item.optInt("attempts", 0) + 1).put("lastError", outcome.reason == null ? outcome.status : outcome.reason)
      .put("lastTriedAt", System.currentTimeMillis());
    String slot = item.getString("slot");
    item.remove("slot");
    db.setItem(slot, item.toString());
    failed++;
    lastError = outcome.reason == null ? outcome.status : outcome.reason;
    row.put("ok", false).put("reason", lastError);
   }
   results.put(row);
  }
  return new JSONObject().put("ok", failed == 0 && conflicts == 0).put("attempted", attempt).put("sent", sent)
    .put("failed", failed).put("conflicts", conflicts).put("remaining", pending(db, userId, organizationId, cabinetId).length())
    .put("results", results).put("receipts", receipts).put("refusals", refusals)
    .put("transferId", transferId == null ? "" : transferId)
    .put("lastError", lastError == null ? "" : lastError);
 }

 /**
  * The reply for the PC. It is built only from what the server confirmed, so a document that was
  * not confirmed is never reported as sent — and the PC, in turn, only marks these as sent.
  */
 /**
  * The answer file the phone saves for the computer. Same shape as `buildPhoneAnswer` in
  * shared/pc-to-phone.mjs, and it is written only from receipts the server confirmed.
  */
 static JSONObject answerFile(JSONArray receipts, JSONArray refusals, String userId, String organizationId, String cabinetId, String transferId, long answeredAt) throws Exception {
  return new JSONObject()
    .put("format", ANSWER_FORMAT)
    .put("transferId", transferId == null ? "" : transferId)
    .put("scope", new JSONObject().put("userId", userId).put("organizationId", organizationId).put("cabinetId", cabinetId))
    .put("accepted", new JSONArray(receipts.toString()))
    .put("refused", new JSONArray(refusals.toString()))
    .put("answeredAt", answeredAt);
 }

 static JSONObject answer(Store db, String userId, String organizationId, String cabinetId, String transferId) throws Exception {
  JSONArray accepted = new JSONArray();
  JSONArray refused = new JSONArray();
  String wanted = transferId == null ? "" : transferId;
  for (String key : keys(db, SENT_PREFIX, userId, organizationId, cabinetId)) {
   String raw = db.getItem(key);
   if (raw == null) continue;
   JSONObject item = new JSONObject(raw);
   // A receipt for one transfer must never be reported as a receipt for another: the transfer
   // id is part of the key, and the row is read back rather than trusted by position.
   if (!wanted.isEmpty() && !key.startsWith(sentSlot(userId, organizationId, cabinetId, wanted, ""))) continue;
   JSONObject entry = new JSONObject().put("clientDocId", item.optString("clientDocId"))
     .put("serverDocumentId", item.optString("serverDocumentId")).put("revision", item.optInt("revision", 0))
     .put("contentHash", item.optString("contentHash"));
   if (item.has("title") && !item.isNull("title")) entry.put("title", item.optString("title", ""));
   accepted.put(entry);
   if (accepted.length() >= 500) break;
  }
  for (String key : keys(db, PENDING_PREFIX, userId, organizationId, cabinetId)) {
   String raw = db.getItem(key);
   if (raw == null) continue;
   JSONObject item = new JSONObject(raw);
   if (item.optBoolean("conflict", false)) {
    refused.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "conflict"));
   } else if (item.optBoolean("serverDeleted", false)) {
    refused.put(new JSONObject().put("clientDocId", item.optString("clientDocId")).put("reason", "document_deleted"));
   }
  }
  return new JSONObject().put("transferId", transferId == null ? "" : transferId).put("accepted", accepted).put("refused", refused)
    .put("answeredAt", System.currentTimeMillis());
 }

 static String latestTransferId(Store db, String userId, String organizationId, String cabinetId) throws Exception {
  if (db == null) return "";
  for (String key : keys(db, PENDING_PREFIX, userId, organizationId, cabinetId)) {
   String raw = db.getItem(key);
   if (raw == null) continue;
   String id = new JSONObject(raw).optString("transferId", "");
   if (!id.isEmpty()) return id;
  }
  String latestId = "";
  long latestAt = -1L;
  for (String key : keys(db, TRANSFER_PREFIX, userId, organizationId, cabinetId)) {
   String raw = db.getItem(key);
   if (raw == null) continue;
   JSONObject marker = new JSONObject(raw);
   long at = marker.optLong("at", 0L);
   String id = marker.optString("transferId", "");
   if (!id.isEmpty() && at >= latestAt) {
    latestAt = at;
    latestId = id;
   }
  }
  return latestId;
 }

 private static String reasonOf(Exception error) {
  String message = error == null || error.getMessage() == null ? "network_error" : error.getMessage();
  return message.length() > 200 ? message.substring(0, 200) : message;
 }

 // ---------------------------------------------------------------------------------------
 // The real transport: HTTPS to the project, with the session the application already has
 // ---------------------------------------------------------------------------------------

 /**
  * Sends the RPC over HTTPS with the access token the phone already holds. It is deliberately
  * small: one POST, a size limit, a timeout, and no retry of its own — the queue is the retry.
  */
 static final class HttpsTransport implements Transport {
  private static final int TIMEOUT_MS = 20000;
  private final String baseUrl, publishableKey, accessToken;

  HttpsTransport(String baseUrl, String publishableKey, String accessToken) {
   this.baseUrl = baseUrl == null ? null : baseUrl.replaceAll("/+$", "");
   this.publishableKey = publishableKey;
   this.accessToken = accessToken;
  }

  @Override public JSONObject rpc(String function, JSONObject args) throws Exception {
   if (baseUrl == null || !baseUrl.startsWith("https://")) throw new java.io.IOException("https_required");
   if (accessToken == null || accessToken.isEmpty()) throw new java.io.IOException("not_signed_in");
   if (function == null || !function.matches("[a-z_]{3,80}")) throw new java.io.IOException("bad_function");
   byte[] body = args.toString().getBytes(StandardCharsets.UTF_8);
   if (body.length > 9L * 1024L * 1024L) throw new java.io.IOException("too_large");
   HttpURLConnection connection = (HttpURLConnection) new URL(baseUrl + "/rest/v1/rpc/" + function).openConnection();
   try {
    connection.setRequestMethod("POST");
    connection.setConnectTimeout(TIMEOUT_MS);
    connection.setReadTimeout(TIMEOUT_MS);
    connection.setDoOutput(true);
    connection.setRequestProperty("Content-Type", "application/json");
    connection.setRequestProperty("Accept", "application/json");
    connection.setRequestProperty("apikey", publishableKey == null ? "" : publishableKey);
    connection.setRequestProperty("Authorization", "Bearer " + accessToken);
    try (OutputStream out = connection.getOutputStream()) {
     out.write(body);
    }
    int status = connection.getResponseCode();
    InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
    if (stream != null) {
     try (InputStream in = stream) {
      byte[] chunk = new byte[8192];
      long total = 0;
      for (int n; (n = in.read(chunk)) != -1; ) {
       total += n;
       if (total > MAX_ANSWER_BYTES) throw new java.io.IOException("answer_too_large");
       buffer.write(chunk, 0, n);
      }
     }
    }
    String text = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    if (status < 200 || status >= 300) {
     // The server's own message is kept: "sync scope denied" is what a person should see, not
     // "HTTP 403".
     JSONObject error = null;
     try {
      error = new JSONObject(text);
     } catch (Exception ignored) {
     }
     String message = error == null ? "HTTP " + status : error.optString("message", error.optString("msg", "HTTP " + status));
     throw new java.io.IOException(message);
    }
    return new JSONObject(text);
   } finally {
    connection.disconnect();
   }
  }
 }
}
