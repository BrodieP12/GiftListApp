-- Undoes 015_image_upload_moderation_log.sql: drops the image_uploads log.
-- Roll back the Edge Functions first (they write to it; until then they log
-- an error on every upload but still work). The moderation-flagged bucket is
-- left in place because Storage won't let SQL delete a bucket that holds
-- files: empty and delete it from the dashboard if it should go too.

begin;

drop table if exists public.image_uploads;

commit;
