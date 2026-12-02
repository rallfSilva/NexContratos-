import { auth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export const POST = () => auth.handlers.logout();
