import { trelloLifecycle } from '@/lib/integrations/trelloLifecycle';

export const POST = (request: Request) => trelloLifecycle(request, 'disconnect');
