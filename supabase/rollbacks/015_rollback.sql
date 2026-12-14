-- Undoes 015_image_upload_moderation_log.sql: drops the image_uploads log.
-- Roll back the Edge Functions first (they write to it; until then they log
-- an error on every upload but still work).

begin;

drop table if exists public.image_uploads;

commit;
