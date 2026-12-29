-- 0058 · For Sale: a list for Facebook (2026-12-29).
--
-- salePool gains a fourth value, 'facebook', next to 'palmstreet', 'shopify'
-- (theBAE's website) and 'boygardening'. A plant is on one list at a time, so
-- moving it between them can't leave it for sale in two places.
--
-- Until this runs the Facebook tab shows, but nothing can be put on it.
-- Idempotent. Apply by hand in the Supabase SQL editor.

alter table inventory_items drop constraint if exists inventory_items_sale_pool_check;
alter table inventory_items add constraint inventory_items_sale_pool_check
  check ("salePool" is null or "salePool" in ('palmstreet', 'shopify', 'boygardening', 'facebook'));

insert into applied_migrations (id) values ('0058_facebook_list')
  on conflict (id) do nothing;
