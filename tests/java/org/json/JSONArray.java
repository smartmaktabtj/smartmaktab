package org.json;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * A small JSON array for the JVM tests, beside {@link JSONObject}.
 *
 * <p>Like the object beside it, this is the subset these tests need, not a full `org.json`: append,
 * iterate by index, and print. A string argument means "parse this JSON array" only in the one
 * place the transfer code builds an array from another array's text, and it parses rather than
 * storing the text, so a malformed value fails loudly.
 */
public class JSONArray {

 private final List<Object> items = new ArrayList<>();

 public JSONArray() {}

 public JSONArray(Collection<?> collection) {
  if (collection != null) items.addAll(collection);
 }

 public JSONArray(String text) {
  if (text == null) throw new JSONObject.JSONException("null text");
  Object parsed = new JSONObject.Parser(text).parseDocument();
  if (!(parsed instanceof JSONArray)) throw new JSONObject.JSONException("not an array");
  items.addAll(((JSONArray) parsed).items);
 }

 public JSONArray put(Object value) { items.add(value); return this; }

 public int length() { return items.size(); }

 public Object get(int index) { return items.get(index); }

 public JSONObject getJSONObject(int index) {
  Object value = items.get(index);
  if (!(value instanceof JSONObject)) throw new JSONObject.JSONException("not an object at " + index);
  return (JSONObject) value;
 }

 public JSONObject optJSONObject(int index) {
  if (index < 0 || index >= items.size()) return null;
  Object value = items.get(index);
  return value instanceof JSONObject ? (JSONObject) value : null;
 }

 @Override public String toString() {
  StringBuilder out = new StringBuilder("[");
  for (int i = 0; i < items.size(); i++) {
   if (i > 0) out.append(',');
   out.append(JSONObject.render(items.get(i)));
  }
  return out.append(']').toString();
 }
}
