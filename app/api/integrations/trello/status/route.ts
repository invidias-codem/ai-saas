import { trelloLifecycle } from '@/lib/integrations/trelloLifecycle';

export const GET = (request: Request) => trelloLifecycle(request, 'status');
