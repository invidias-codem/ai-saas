import { handleApplication } from '@/lib/referral/intake';

export const GET = (req: Request) => handleApplication(req, 'pending');
export const PATCH = (req: Request) => handleApplication(req, 'review');
