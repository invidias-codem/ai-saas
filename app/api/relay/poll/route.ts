import { holdRelayCommand } from '@/lib/security/relayAccess';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  return holdRelayCommand(req, 'query');
}
