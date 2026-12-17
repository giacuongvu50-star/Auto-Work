import { requireAdminSession } from '@/lib/admin/session';
import template from '../../../../../../../workflows/comfyui/media.workflow.json';
export const runtime='nodejs';
export async function GET() {
  await requireAdminSession('/admin/production/workflows');
  // Fixed path, fixed template: contains no real job ID, user material, provider credential or result.
  return new Response(JSON.stringify(template,null,2),{headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="gravity-media.workflow.json"','Cache-Control':'private, no-store'}});
}
