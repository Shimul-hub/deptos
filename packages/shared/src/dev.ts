import { z } from 'zod';

/** Development-only overview of what the database holds. Counts only, no personal data. */
export const databaseSummarySchema = z.object({
  counts: z.array(z.object({ label: z.string(), count: z.number() })),
  semesters: z.array(
    z.object({
      batch: z.string(),
      code: z.string(),
      academicSession: z.string(),
      status: z.string(),
      offerings: z.number(),
      students: z.number(),
    }),
  ),
});

export type DatabaseSummary = z.infer<typeof databaseSummarySchema>;
