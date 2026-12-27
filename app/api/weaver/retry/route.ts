import { checkDispatchAccess } from '@/lib/security/dispatchAccess';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  return checkDispatchAccess(request);
}
