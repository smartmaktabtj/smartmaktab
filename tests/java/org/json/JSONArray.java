package org.json;
import java.util.*;
public class JSONArray {
 private final List<Object> items=new ArrayList<>();
 public JSONArray(){}
 public JSONArray(String unused){throw new UnsupportedOperationException("JSON parser is not used by these selection tests");}
 public JSONArray put(Object value){items.add(value);return this;}
 public int length(){return items.size();}
 public JSONObject optJSONObject(int index){Object value=items.get(index);return value instanceof JSONObject?(JSONObject)value:null;}
}
