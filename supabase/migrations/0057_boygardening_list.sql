-- 0057 · For Sale: a list for BoyGardening's website (2026-12-27).
--
-- salePool gains a third value, 'boygardening', next to 'palmstreet' and
-- 'shopify' (theBAE's website). A plant is on one list at a time, so moving it
-- between them can't leave it for sale in two places.
--
-- Until this runs the BoyGardening Website tab shows, but nothing can be put
-- on it. Idempotent. Apply by hand in the Supabase SQL editor.

alter table inventory_items drop constraint if exists inventory_items_sale_pool_check;
alter table inventory_items add constraint inventory_items_sale_pool_check
  check ("salePool" is null or "salePool" in ('palmstreet', 'shopify', 'boygardening'));

insert into applied_migrations (id) values ('0057_boygardening_list')
  on conflict (id) do nothing;
