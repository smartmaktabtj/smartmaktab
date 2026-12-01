package org.json;
import java.util.*;
public class JSONObject {
 private final Map<String,Object> values=new HashMap<>();
 public JSONObject put(String key,Object value){values.put(key,value);return this;}
 public String optString(String key){Object value=values.get(key);return value instanceof String?(String)value:"";}
 public boolean optBoolean(String key){return Boolean.TRUE.equals(values.get(key));}
 public long optLong(String key,long fallback){Object value=values.get(key);return value instanceof Number?((Number)value).longValue():fallback;}
 public JSONArray optJSONArray(String key){Object value=values.get(key);return value instanceof JSONArray?(JSONArray)value:null;}
}
