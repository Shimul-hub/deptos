-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "lab_hours" DECIMAL(4,1),
ADD COLUMN     "theory_hours" DECIMAL(4,1);

-- AlterTable
ALTER TABLE "semesters" ALTER COLUMN "start_date" DROP NOT NULL,
ALTER COLUMN "end_date" DROP NOT NULL;

-- AlterTable
ALTER TABLE "student_profiles" ADD COLUMN     "section" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "batches_department_id_admission_session_key" ON "batches"("department_id", "admission_session");


-- Hand-written rules.

-- Real SUST codes: "CSE 450", "CSE 0613 1133", "EEE 0713 1109D", "CSE 202B".
ALTER TABLE "courses" DROP CONSTRAINT "courses_code_format";
ALTER TABLE "courses"
  ADD CONSTRAINT "courses_code_format" CHECK ("code" ~ '^[A-Z]{2,6} [0-9]{3,4}( [0-9]{4})?[A-Z]?$'),
  ADD CONSTRAINT "courses_hours_range" CHECK (
    ("theory_hours" IS NULL OR "theory_hours" BETWEEN 0 AND 20) AND
    ("lab_hours" IS NULL OR "lab_hours" BETWEEN 0 AND 20));

ALTER TABLE "semesters"
  ADD CONSTRAINT "semesters_dates_together" CHECK (("start_date" IS NULL) = ("end_date" IS NULL)),
  ADD CONSTRAINT "semesters_active_has_dates" CHECK ("status" <> 'ACTIVE' OR "start_date" IS NOT NULL);

ALTER TABLE "batches"
  ADD CONSTRAINT "batches_session_format" CHECK ("admission_session" ~ '^[0-9]{4}-[0-9]{2}$');

ALTER TABLE "student_profiles"
  ADD CONSTRAINT "student_profiles_section_format" CHECK ("section" IS NULL OR "section" ~ '^[A-Z]$');

ALTER TABLE "course_offerings"
  ADD CONSTRAINT "course_offerings_section_format" CHECK ("section" = '' OR "section" ~ '^[A-Z]$');
