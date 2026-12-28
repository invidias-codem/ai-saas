import { holdRelayCommand } from '@/lib/security/relayAccess';

// A Clerk session plus an unrelated Supabase code cannot attest device
// ownership. Keep the verifier and authorization code outside this process.
export async function POST(request: Request) {
  return holdRelayCommand(request, 'mutation');
}
