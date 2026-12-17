CREATE FUNCTION public.current_vedmax_revision() RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT coalesce(max(revision), 0) FROM public.vedmax_workflow_versions
$$;
