import type { PortalAccountStatus } from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const ACCOUNT_TONE: Record<PortalAccountStatus, BadgeTone> = {
  invited: 'info',
  active: 'ok',
  suspended: 'warn',
  revoked: 'neutral',
};
