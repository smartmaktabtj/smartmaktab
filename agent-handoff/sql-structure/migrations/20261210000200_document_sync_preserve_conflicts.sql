-- Keep an unresolved conflict intact; a third edit must never silently replace
-- the version waiting for a person's decision. Never treat equal client-supplied
-- hashes as proof that distinct text is identical.
do $$
declare
  fn regprocedure := 'public.sync_local_document_push(text,uuid,text,text,text,text,integer,text)'::regprocedure;
  definition text := replace(pg_get_functiondef(fn), chr(13), ''); -- Normalize SQL Editor CRLF before matching.
  old_token text := E'    if found then\n      return jsonb_build_object(\n        ''ok'', true, ''duplicate'', true, ''status'', ''unchanged'',';
  new_token text := E'    if found and token_row.client_doc_id <> clean_id then\n      raise exception ''client_token_reused'' using errcode = ''22023'';\n    end if;\n    if found and token_row.html = clean_html and token_row.title = clean_title and token_row.content_hash = clean_hash and token_row.conflict_hash is null then\n      return jsonb_build_object(\n        ''ok'', true, ''duplicate'', true, ''status'', ''unchanged'',';
  old_check text := E'  -- The same text again is not a new revision: a device that re-sends after a lost answer';
  new_check text := E'  -- Never silently replace an unresolved conflict. The incoming copy remains on the sender.\n  if row_current.conflict_hash is not null then\n    raise exception ''document_conflict_pending'' using errcode = ''P0001'';\n  end if;\n  if row_current.content_hash = clean_hash and row_current.html <> clean_html then\n    raise exception ''content_hash_collision'' using errcode = ''22023'';\n  end if;\n\n  -- The same text again is not a new revision: a device that re-sends after a lost answer';
  old_same text := '  if row_current.content_hash = clean_hash then';
  new_same text := '  if row_current.content_hash = clean_hash and row_current.html = clean_html and row_current.title = clean_title then';
begin
  if position(old_token in definition)=0 or position(old_check in definition)=0 or position(old_same in definition)=0 then
    raise exception 'unexpected document sync definition';
  end if;
  definition := replace(definition,old_token,new_token);
  definition := replace(definition,old_check,new_check);
  definition := replace(definition,old_same,new_same);
  execute definition;
end;
$$;
