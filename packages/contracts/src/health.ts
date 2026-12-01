import { z } from 'zod';

export const dependencyStatusSchema = z.enum(['up', 'down']);

export const healthCheckSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string(),
  version: z.string(),
  timestamp: z.iso.datetime(),
  dependencies: z.record(z.string(), dependencyStatusSchema),
});

export type HealthCheck = z.infer<typeof healthCheckSchema>;
