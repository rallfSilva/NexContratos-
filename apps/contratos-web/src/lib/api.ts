import 'server-only';
import { auth } from './auth';

export { ApiError, type ProblemDetails } from '@nexmind/web-auth';
export const api = auth.api;
export const apiStream = auth.apiStream;
