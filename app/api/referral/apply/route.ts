import { handleApplication } from '@/lib/referral/intake';

export const POST = (req: Request) => handleApplication(req, 'submit');
export const GET = (req: Request) => handleApplication(req, 'status');
