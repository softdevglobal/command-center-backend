-- Allows Sophie business knowledge to be filed under the Pink product.
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.
-- Rollback: delete any 'pink' rows first, then re-add the old check with ('all', 'black', 'trade').
alter table public.sophie_business_knowledge drop constraint if exists sophie_business_knowledge_product_check;
alter table public.sophie_business_knowledge add constraint sophie_business_knowledge_product_check check (product in ('all', 'black', 'pink', 'trade'));
