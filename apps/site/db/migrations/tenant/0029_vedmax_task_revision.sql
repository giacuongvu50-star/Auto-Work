ALTER TABLE plan_tasks ADD COLUMN workflow_revision integer;
-- Legacy tasks have no per-shot history. Adopt the deployment baseline even for idle tenants.
UPDATE plan_tasks SET workflow_revision = (
  SELECT coalesce(max(revision), 0) FROM public.vedmax_workflow_versions
  WHERE published_at <= (SELECT applied_at FROM public.schema_migrations WHERE name='0026_vedmax_task_revision.sql')
);
ALTER TABLE plan_tasks ALTER COLUMN workflow_revision SET DEFAULT public.current_vedmax_revision();
ALTER TABLE plan_tasks ALTER COLUMN workflow_revision SET NOT NULL;
