-- Undoes 027_thank_yous.sql. Thank-you ticks and gifts added by hand go.

begin;

drop function if exists public.send_thank_you(uuid, uuid, text);
drop function if exists public.set_gift_thanked(uuid, uuid, boolean);
drop function if exists public.revealed_giver(uuid, uuid);
drop function if exists public.get_gift_givers(uuid);
drop function if exists public.revealed_occasion(uuid);
drop table if exists public.gift_thanks;
drop function if exists public.last_occasion_date(date, boolean, date);

commit;
