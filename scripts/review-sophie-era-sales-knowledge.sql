-- Review of the Sophie-era sales knowledge, before Tinara's entries are published.
-- Tinara's pack (R02) fixes the sales persona as Tinara, so older BMS Pros Trade entries that name Sophie, or that carry
-- prices or promises Tinara must not repeat, should be reviewed by a person. Run on staging first.
--
-- STEP 1 (safe, read only): list every published BMS Pros entry for Trade that is not one of Tinara's.
select id, title, published, updated_at,
       (content ~* 'sophie')                                  as mentions_sophie,
       (content ~* '(\$|A\$)\s?\d|per minute|per hour|unlimited|guarantee') as has_price_or_promise,
       left(content, 160)                                     as start_of_content
from public.sophie_business_knowledge
where scope = 'bms_pros'
  and product in ('trade', 'all')
  and title not like 'Tinara KB-%'
order by published desc, updated_at desc;

-- STEP 2 (a person decides, then runs it for the ids they chose): UNPUBLISH, do not remove. Unpublished entries stop being
-- searchable and can be published again, so this is reversible. Replace the ids, then remove the leading dashes.
--
-- update public.sophie_business_knowledge
--    set published = false, updated_at = now()
--  where scope = 'bms_pros'
--    and product in ('trade', 'all')
--    and title not like 'Tinara KB-%'
--    and id in ('00000000-0000-0000-0000-000000000000');
--
-- After unpublishing, re-index so search drops the old passages: npx tsx scripts/backfill-super-rag.ts
--
-- STEP 3 (only after step 2 is checked, and only if the team wants the rows gone): deleting is permanent, and each
-- entry's saved versions are kept in sophie_business_knowledge_versions. This script does not delete anything.
