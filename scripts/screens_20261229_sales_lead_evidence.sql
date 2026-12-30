-- Atomically update the evidence stored on the existing Trade lead and write
-- a metadata-only audit event. The API validates and redacts the evidence first.
CREATE OR REPLACE FUNCTION public.update_trade_sales_lead_evidence(
  p_tenant_id text,
  p_lead_id text,
  p_expected_version integer,
  p_evidence jsonb,
  p_actor_id text,
  p_updated_at timestamptz
)
RETURNS TABLE(version integer, evidence jsonb, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  current_lead public.sales_pipeline_leads%ROWTYPE;
  new_version integer;
BEGIN
  SELECT * INTO current_lead
  FROM public.sales_pipeline_leads
  WHERE tenant_id = p_tenant_id
    AND product = 'trade'
    AND id = p_lead_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF current_lead.version <> p_expected_version THEN
    RAISE EXCEPTION 'LEAD_VERSION_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.sales_pipeline_leads AS lead
  SET qualification = COALESCE(current_lead.qualification, '{}'::jsonb)
        || jsonb_build_object('leadEvidence', p_evidence),
      version = current_lead.version + 1,
      updated_by = p_actor_id,
      updated_at = p_updated_at
  WHERE lead.tenant_id = p_tenant_id
    AND lead.product = 'trade'
    AND lead.id = p_lead_id
    AND lead.version = p_expected_version
    AND lead.deleted_at IS NULL
  RETURNING lead.version INTO new_version;

  IF new_version IS NULL THEN
    RAISE EXCEPTION 'LEAD_VERSION_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.sales_audit_events (
    tenant_id, lead_id, actor_type, actor_id, action, detail, created_at
  ) VALUES (
    p_tenant_id,
    p_lead_id,
    'human',
    p_actor_id,
    'lead.brief.updated',
    jsonb_build_object(
      'need_id', p_evidence->>'need_id',
      'status', p_evidence->>'status',
      'source', p_evidence->>'source'
    ),
    p_updated_at
  );

  RETURN QUERY SELECT new_version, p_evidence, p_updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.update_trade_sales_lead_evidence(text, text, integer, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_trade_sales_lead_evidence(text, text, integer, jsonb, text, timestamptz) TO service_role;
