import { holdRelayCommand } from '@/lib/security/relayAccess';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  return holdRelayCommand(req, 'mutation');
}
