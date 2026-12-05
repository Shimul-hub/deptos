// Loads the weekly routine from the department's routine sheets:
//
//   npm run routine:load -- --batches Student.xlsx --teachers Teacher.xlsx
//   npm run routine:load -- --batches Student.xlsx --teachers Teacher.xlsx --apply
//
// --batches   grid with one block per batch section ("3/2 (2022-23) A")
// --teachers  grid with one block per teacher; used for the courses CSE
//             teachers give to other departments
// --apply     write the classes (without it, only a report is printed)
// --replace   first remove the classes already in those semesters' routines
//
// Every class goes through the same checks as the Routine builder, so a clash
// in the sheets is reported and left out rather than saved.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AuditActor } from '../lib/audit';
import { AppError } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { readTable } from '../modules/admin/import/spreadsheet';
import { parseRoutineGrid } from '../modules/routine/routine-import/parse-routine-grid';
import {
  applyRoutinePlan,
  planBatchRoutine,
  planOtherDepartmentRoutine,
  type RoutinePlan,
} from '../modules/routine/routine-import/plan-routine-import';
import { deleteEntry } from '../modules/routine/routine.service';

const AUDIT: AuditActor = {
  actorId: null,
  actorRole: 'SYSTEM',
  requestId: 'cli:routine-load',
  ipAddress: null,
};

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function readGrid(file: string) {
  // npm runs workspace scripts from apps/api; paths are relative to where it was typed.
  const full = path.resolve(process.env.INIT_CWD ?? process.cwd(), file);
  return parseRoutineGrid(await readTable(await readFile(full), path.basename(full)));
}

function report(title: string, lines: string[]) {
  if (lines.length === 0) return;
  console.log(`\n${title} (${lines.length}):`);
  for (const line of lines) console.log(`  - ${line}`);
}

async function main() {
  const batches = argument('batches');
  const teachers = argument('teachers');
  const apply = process.argv.includes('--apply');
  const replace = process.argv.includes('--replace');
  if (!batches && !teachers) {
    console.error(
      'Usage: npm run routine:load -- --batches Student.xlsx [--teachers Teacher.xlsx] [--apply] [--replace]',
    );
    process.exit(1);
  }

  const plans: RoutinePlan[] = [];
  if (batches) plans.push(await planBatchRoutine(prisma, await readGrid(batches)));
  if (teachers) plans.push(await planOtherDepartmentRoutine(prisma, await readGrid(teachers)));
  const plan: RoutinePlan = {
    classes: plans.flatMap((p) => p.classes),
    teacherChanges: plans.flatMap((p) => p.teacherChanges),
    notes: plans.flatMap((p) => p.notes),
    problems: plans.flatMap((p) => p.problems),
  };

  const perSemester = new Map<string, number>();
  for (const c of plan.classes) {
    const name = c.label.split(' · ')[0]!;
    perSemester.set(name, (perSemester.get(name) ?? 0) + 1);
  }
  console.log(`Read ${plan.classes.length} weekly classes:`);
  for (const [name, count] of [...perSemester].sort()) console.log(`  ${name}: ${count}`);
  report(
    'Course teachers to change to the ones in the routine',
    plan.teacherChanges.map(
      (c) => `${c.label}: ${c.before.join(', ') || 'nobody'} → ${c.after.join(', ')}`,
    ),
  );
  report('Read with a correction', plan.notes);
  report('Left out', plan.problems);

  const semesterIds = [...new Set(plan.classes.map((c) => c.semesterId))];
  const existing = await prisma.routineEntry.findMany({
    where: { offering: { semesterId: { in: semesterIds } } },
    select: { id: true },
  });

  if (!apply) {
    console.log('\nNothing was saved. Run again with --apply to put these classes in the routine.');
    if (existing.length > 0) {
      console.log(
        `Those semesters already have ${existing.length} classes; add --replace to remove them first.`,
      );
    }
    return;
  }
  if (existing.length > 0 && !replace) {
    console.error(
      `\nThose semesters already have ${existing.length} classes in the routine. Add --replace to remove them first.`,
    );
    process.exit(1);
  }
  for (const entry of existing) await deleteEntry(entry.id, AUDIT);
  if (existing.length > 0) console.log(`\nRemoved the ${existing.length} classes that were there.`);

  const result = await applyRoutinePlan(plan, AUDIT);
  if (plan.teacherChanges.length > 0) {
    console.log(`\nChanged the teachers of ${plan.teacherChanges.length} courses.`);
  }
  console.log(`\nPut ${result.created} classes in the routine.`);
  report(
    'Refused because of a clash',
    result.refused.map((r) => `${r.label}: ${r.message}`),
  );
}

main()
  .catch((error) => {
    console.error(error instanceof AppError ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
