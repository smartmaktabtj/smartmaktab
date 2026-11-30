-- ============================================================================
-- Stage 6: Keep Only Latest Receipt Image Per User + Unread-Only Notifications
-- ============================================================================

-- 1. One-time cleanup: keep receipt_image_data ONLY on the newest submission per user
with ranked as (
  select id,
         row_number() over (
           partition by submitted_by
           order by created_at desc, id desc
         ) as rn
  from public.payment_submissions
  where submitted_by is not null
    and receipt_image_data is not null
)
update public.payment_submissions ps
set receipt_image_data = null
from ranked r
where ps.id = r.id
  and r.rn > 1;

-- 2. Trigger: whenever a user submits a new receipt image, automatically clear
--    receipt_image_data on all older submissions of that user (preserving payment metadata).
create or replace function smartmaktab_private.prune_previous_user_receipt_images()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if new.submitted_by is not null and new.receipt_image_data is not null and length(new.receipt_image_data) > 0 then
    update public.payment_submissions
    set receipt_image_data = null
    where submitted_by = new.submitted_by
      and id <> new.id
      and receipt_image_data is not null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prune_previous_user_receipt_images on public.payment_submissions;
create trigger trg_prune_previous_user_receipt_images
  after insert or update of receipt_image_data on public.payment_submissions
  for each row
  when (new.receipt_image_data is not null and length(new.receipt_image_data) > 0)
  execute function smartmaktab_private.prune_previous_user_receipt_images();

-- 3. Return ONLY unread notifications (is_read = false) so viewed notifications
--    disappear permanently on both PC and phone.
create or replace function public.get_my_notifications()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  out_rows jsonb;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'organization_id', n.organization_id,
    'kind', n.kind,
    'title_tg', n.title_tg,
    'title_ru', n.title_ru,
    'body_tg', n.body_tg,
    'body_ru', n.body_ru,
    'meta', n.meta,
    'is_read', n.is_read,
    'created_at', n.created_at
  ) order by n.created_at desc), '[]'::jsonb)
  into out_rows
  from (
    select *
    from public.user_notifications u
    where u.user_id = actor_id
      and u.is_read = false
    order by u.created_at desc
    limit 40
  ) n;

  return out_rows;
end;
$$;

revoke all on function public.get_my_notifications() from public, anon;
grant execute on function public.get_my_notifications() to authenticated;
