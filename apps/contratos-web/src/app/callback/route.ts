import type { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) => auth.handlers.callback(request);
