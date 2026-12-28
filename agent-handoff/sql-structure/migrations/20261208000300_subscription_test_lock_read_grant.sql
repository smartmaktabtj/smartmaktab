-- RLS still controls which memberships an authenticated user may read.
-- Production applied this grant as 20261201115821; reconcile migration history before automated deployment.
grant select (subscription_test_locked) on public.school_memberships to authenticated;
