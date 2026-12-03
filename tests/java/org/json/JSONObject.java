package org.json;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A small JSON object for the JVM tests that have to run without Android.
 *
 * <p>It is NOT a full implementation: it holds values in a map and parses the subset of JSON these
 * tests produce and read (objects, arrays, strings, integers, booleans, null). It exists because
 * `org.json` ships with Android and these tests run on a plain JDK, and because the tests must
 * exercise the real parsing path — a stub that only stored what it was given would let a broken
 * answer file pass.
 *
 * <p>Behaviour deliberately follows `org.json`: `optString(key)` is `""` for a missing key,
 * `optString(key, null)` is `null` for a missing key, `getString` throws `JSONException`, numbers
 * are `long` unless they have a fraction, and the order of keys is the order they were put in.
 */
public class JSONObject {

 /** The exception `org.json` throws; the tests catch it by type. */
 public static class JSONException extends RuntimeException {
  public JSONException(String message) { super(message); }
 }

 private final Map<String, Object> values = new LinkedHashMap<>();

 public JSONObject() {}

 public JSONObject(String text) {
  if (text == null) throw new JSONException("null text");
  Object parsed = new Parser(text).parseDocument();
  if (!(parsed instanceof JSONObject)) throw new JSONException("not an object");
  values.putAll(((JSONObject) parsed).values);
 }

 public JSONObject put(String key, Object value) {
  if (key == null) throw new JSONException("null key");
  if (value == null) values.remove(key);
  else values.put(key, value);
  return this;
 }

 public boolean has(String key) { return values.containsKey(key); }

 public boolean isNull(String key) { return !values.containsKey(key) || values.get(key) == null; }

 public Object remove(String key) { return values.remove(key); }

 public JSONObject getJSONObject(String key) {
  Object value = values.get(key);
  if (!(value instanceof JSONObject)) throw new JSONException("not an object at " + key);
  return (JSONObject) value;
 }

 public JSONArray getJSONArray(String key) {
  Object value = values.get(key);
  if (!(value instanceof JSONArray)) throw new JSONException("not an array at " + key);
  return (JSONArray) value;
 }

 public String getString(String key) {
  Object value = values.get(key);
  if (!(value instanceof String)) throw new JSONException("not a string at " + key);
  return (String) value;
 }

 public boolean getBoolean(String key) {
  Object value = values.get(key);
  if (!(value instanceof Boolean)) throw new JSONException("not a boolean at " + key);
  return (Boolean) value;
 }

 public int getInt(String key) { return (int) getLong(key); }

 public long getLong(String key) {
  Object value = values.get(key);
  if (!(value instanceof Number)) throw new JSONException("not a number at " + key);
  return ((Number) value).longValue();
 }

 public String optString(String key) { return optString(key, ""); }

 public String optString(String key, String fallback) {
  Object value = values.get(key);
  if (value == null) return fallback;
  if (value instanceof String) return (String) value;
  return String.valueOf(value);
 }

 public int optInt(String key) { return optInt(key, 0); }

 public int optInt(String key, int fallback) {
  Object value = values.get(key);
  return value instanceof Number ? ((Number) value).intValue() : fallback;
 }

 public long optLong(String key, long fallback) {
  Object value = values.get(key);
  return value instanceof Number ? ((Number) value).longValue() : fallback;
 }

 public boolean optBoolean(String key) { return optBoolean(key, false); }

 public boolean optBoolean(String key, boolean fallback) {
  Object value = values.get(key);
  return value instanceof Boolean ? (Boolean) value : fallback;
 }

 public JSONArray optJSONArray(String key) {
  Object value = values.get(key);
  return value instanceof JSONArray ? (JSONArray) value : null;
 }

 public JSONObject optJSONObject(String key) {
  Object value = values.get(key);
  return value instanceof JSONObject ? (JSONObject) value : null;
 }

 /** The text of this object, in insertion order. Numbers are written as longs unless fractional. */
 @Override public String toString() {
  StringBuilder out = new StringBuilder("{");
  boolean first = true;
  for (Map.Entry<String, Object> entry : values.entrySet()) {
   if (!first) out.append(',');
   first = false;
   out.append(quote(entry.getKey())).append(':').append(render(entry.getValue()));
  }
  return out.append('}').toString();
 }

 static String render(Object value) {
  if (value == null) return "null";
  if (value instanceof String) return quote((String) value);
  if (value instanceof JSONObject || value instanceof JSONArray) return value.toString();
  if (value instanceof Number || value instanceof Boolean) return String.valueOf(value);
  return quote(String.valueOf(value));
 }

 static String quote(String text) {
  StringBuilder out = new StringBuilder(text.length() + 2).append('"');
  for (int i = 0; i < text.length(); i++) {
   char letter = text.charAt(i);
   switch (letter) {
    case '"': out.append("\\\""); break;
    case '\\': out.append("\\\\"); break;
    case '\n': out.append("\\n"); break;
    case '\r': out.append("\\r"); break;
    case '\t': out.append("\\t"); break;
    case '\b': out.append("\\b"); break;
    case '\f': out.append("\\f"); break;
    default:
     if (letter < 0x20) out.append(String.format("\\u%04x", (int) letter));
     else out.append(letter);
   }
  }
  return out.append('"').toString();
 }

 /** A recursive-descent parser for the subset described above. */
 static final class Parser {
  private final String text;
  private int at;

  Parser(String text) { this.text = text; }

  Object parseDocument() {
   Object value = parseValue();
   skipSpace();
   if (at != text.length()) throw new JSONException("trailing text at " + at);
   return value;
  }

  private void skipSpace() {
   while (at < text.length() && Character.isWhitespace(text.charAt(at))) at++;
  }

  private Object parseValue() {
   skipSpace();
   if (at >= text.length()) throw new JSONException("unexpected end");
   char letter = text.charAt(at);
   if (letter == '{') return parseObject();
   if (letter == '[') return parseArray();
   if (letter == '"') return parseString();
   if (text.startsWith("true", at)) { at += 4; return Boolean.TRUE; }
   if (text.startsWith("false", at)) { at += 5; return Boolean.FALSE; }
   if (text.startsWith("null", at)) { at += 4; return null; }
   return parseNumber();
  }

  private JSONObject parseObject() {
   JSONObject out = new JSONObject();
   at++; // {
   skipSpace();
   if (at < text.length() && text.charAt(at) == '}') { at++; return out; }
   while (true) {
    skipSpace();
    String key = parseString();
    skipSpace();
    if (at >= text.length() || text.charAt(at) != ':') throw new JSONException("expected : at " + at);
    at++;
    out.put(key, parseValue());
    skipSpace();
    if (at >= text.length()) throw new JSONException("unterminated object");
    char next = text.charAt(at++);
    if (next == '}') return out;
    if (next != ',') throw new JSONException("expected , or } at " + (at - 1));
   }
  }

  private JSONArray parseArray() {
   JSONArray out = new JSONArray();
   at++; // [
   skipSpace();
   if (at < text.length() && text.charAt(at) == ']') { at++; return out; }
   while (true) {
    out.put(parseValue());
    skipSpace();
    if (at >= text.length()) throw new JSONException("unterminated array");
    char next = text.charAt(at++);
    if (next == ']') return out;
    if (next != ',') throw new JSONException("expected , or ] at " + (at - 1));
   }
  }

  private String parseString() {
   if (at >= text.length() || text.charAt(at) != '"') throw new JSONException("expected a string at " + at);
   at++;
   StringBuilder out = new StringBuilder();
   while (at < text.length()) {
    char letter = text.charAt(at++);
    if (letter == '"') return out.toString();
    if (letter != '\\') { out.append(letter); continue; }
    if (at >= text.length()) throw new JSONException("unterminated escape");
    char escape = text.charAt(at++);
    switch (escape) {
     case '"': out.append('"'); break;
     case '\\': out.append('\\'); break;
     case '/': out.append('/'); break;
     case 'b': out.append('\b'); break;
     case 'f': out.append('\f'); break;
     case 'n': out.append('\n'); break;
     case 'r': out.append('\r'); break;
     case 't': out.append('\t'); break;
     case 'u':
      if (at + 4 > text.length()) throw new JSONException("short \\u escape");
      out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
      at += 4;
      break;
     default: throw new JSONException("bad escape \\" + escape);
    }
   }
   throw new JSONException("unterminated string");
  }

  private Object parseNumber() {
   int start = at;
   if (at < text.length() && (text.charAt(at) == '-' || text.charAt(at) == '+')) at++;
   boolean fractional = false;
   while (at < text.length()) {
    char letter = text.charAt(at);
    if (Character.isDigit(letter)) { at++; continue; }
    if (letter == '.' || letter == 'e' || letter == 'E' || letter == '-' || letter == '+') { fractional |= letter == '.' || letter == 'e' || letter == 'E'; at++; continue; }
    break;
   }
   String slice = text.substring(start, at);
   if (slice.isEmpty()) throw new JSONException("expected a value at " + start);
   try {
    return fractional ? (Object) Double.parseDouble(slice) : (Object) Long.parseLong(slice);
   } catch (NumberFormatException error) {
    throw new JSONException("bad number " + slice);
   }
  }
 }
}
