import 'server-only';
import { auth } from './auth';

export { ApiError } from '@nexmind/web-auth';
export const api = auth.api;
export const apiStream = auth.apiStream;
