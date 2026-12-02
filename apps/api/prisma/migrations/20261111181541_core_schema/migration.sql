-- Case-insensitive text, used for e-mail addresses.
CREATE EXTENSION IF NOT EXISTS citext;

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "role" AS ENUM ('STUDENT', 'TEACHER', 'ADMIN');

-- CreateEnum
CREATE TYPE "batch_status" AS ENUM ('ACTIVE', 'GRADUATED');

-- CreateEnum
CREATE TYPE "student_status" AS ENUM ('ACTIVE', 'GRADUATED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "semester_status" AS ENUM ('UPCOMING', 'ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "course_type" AS ENUM ('THEORY', 'LAB', 'PROJECT', 'VIVA', 'OTHER');

-- CreateEnum
CREATE TYPE "enrollment_type" AS ENUM ('REGULAR', 'RETAKE');

-- CreateEnum
CREATE TYPE "enrollment_status" AS ENUM ('ENROLLED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "room_type" AS ENUM ('CLASSROOM', 'LAB', 'SEMINAR_ROOM', 'OTHER');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "password_hash" TEXT,
    "status" "user_status" NOT NULL DEFAULT 'PENDING',
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" UUID NOT NULL,
    "role" "role" NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "granted_by_id" UUID,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batches" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "admission_session" TEXT NOT NULL,
    "status" "batch_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "registration_no" TEXT NOT NULL,
    "class_roll" INTEGER,
    "batch_id" UUID NOT NULL,
    "status" "student_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "student_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "designation" TEXT NOT NULL,
    "initials" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "teacher_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_representatives" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,

    CONSTRAINT "class_representatives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "semesters" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "year_level" SMALLINT NOT NULL,
    "term" SMALLINT NOT NULL,
    "academic_session" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "semester_status" NOT NULL DEFAULT 'UPCOMING',
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "semesters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "credits" DECIMAL(4,2) NOT NULL,
    "type" "course_type" NOT NULL DEFAULT 'THEORY',
    "year_level" SMALLINT,
    "term" SMALLINT,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_offerings" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "semester_id" UUID NOT NULL,
    "section" TEXT NOT NULL DEFAULT '',
    "credits" DECIMAL(4,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_offerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offering_teachers" (
    "offering_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offering_teachers_pkey" PRIMARY KEY ("offering_id","teacher_id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "type" "enrollment_type" NOT NULL DEFAULT 'REGULAR',
    "status" "enrollment_status" NOT NULL DEFAULT 'ENROLLED',
    "enrolled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ(3),

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rooms" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT,
    "building" TEXT,
    "floor" SMALLINT,
    "capacity" INTEGER NOT NULL,
    "type" "room_type" NOT NULL DEFAULT 'CLASSROOM',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "summary" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "offering_id" UUID,
    "semester_id" UUID,
    "batch_id" UUID,
    "request_id" TEXT,
    "ip_address" TEXT,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE INDEX "user_roles_role_idx" ON "user_roles"("role");

-- CreateIndex
CREATE UNIQUE INDEX "departments_code_key" ON "departments"("code");

-- CreateIndex
CREATE UNIQUE INDEX "batches_department_id_name_key" ON "batches"("department_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "student_profiles_user_id_key" ON "student_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_profiles_registration_no_key" ON "student_profiles"("registration_no");

-- CreateIndex
CREATE INDEX "student_profiles_batch_id_idx" ON "student_profiles"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_profiles_batch_id_class_roll_key" ON "student_profiles"("batch_id", "class_roll");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_profiles_user_id_key" ON "teacher_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_profiles_initials_key" ON "teacher_profiles"("initials");

-- CreateIndex
CREATE INDEX "teacher_profiles_department_id_idx" ON "teacher_profiles"("department_id");

-- CreateIndex
CREATE INDEX "class_representatives_batch_id_idx" ON "class_representatives"("batch_id");

-- CreateIndex
CREATE INDEX "class_representatives_student_id_idx" ON "class_representatives"("student_id");

-- CreateIndex
CREATE INDEX "semesters_status_idx" ON "semesters"("status");

-- CreateIndex
CREATE UNIQUE INDEX "semesters_batch_id_year_level_term_key" ON "semesters"("batch_id", "year_level", "term");

-- CreateIndex
CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

-- CreateIndex
CREATE INDEX "courses_department_id_idx" ON "courses"("department_id");

-- CreateIndex
CREATE INDEX "course_offerings_semester_id_idx" ON "course_offerings"("semester_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_offerings_course_id_semester_id_section_key" ON "course_offerings"("course_id", "semester_id", "section");

-- CreateIndex
CREATE INDEX "offering_teachers_teacher_id_idx" ON "offering_teachers"("teacher_id");

-- CreateIndex
CREATE INDEX "enrollments_student_id_idx" ON "enrollments"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_offering_id_student_id_key" ON "enrollments"("offering_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_code_key" ON "rooms"("code");

-- CreateIndex
CREATE INDEX "audit_logs_occurred_at_idx" ON "audit_logs"("occurred_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_occurred_at_idx" ON "audit_logs"("actor_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_logs_offering_id_occurred_at_idx" ON "audit_logs"("offering_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batches" ADD CONSTRAINT "batches_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_profiles" ADD CONSTRAINT "teacher_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_profiles" ADD CONSTRAINT "teacher_profiles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_representatives" ADD CONSTRAINT "class_representatives_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_representatives" ADD CONSTRAINT "class_representatives_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_representatives" ADD CONSTRAINT "class_representatives_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_representatives" ADD CONSTRAINT "class_representatives_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "semesters" ADD CONSTRAINT "semesters_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_offerings" ADD CONSTRAINT "course_offerings_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_offerings" ADD CONSTRAINT "course_offerings_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offering_teachers" ADD CONSTRAINT "offering_teachers_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offering_teachers" ADD CONSTRAINT "offering_teachers_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────
-- Rules the Prisma schema cannot express. Written by hand.
-- ─────────────────────────────────────────────────────────────────────

-- Text that must not be blank.
ALTER TABLE "users"
  ADD CONSTRAINT "users_full_name_not_blank" CHECK (btrim("full_name") <> ''),
  ADD CONSTRAINT "users_email_format" CHECK ("email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

ALTER TABLE "departments"
  ADD CONSTRAINT "departments_code_format" CHECK ("code" ~ '^[A-Z]{2,6}$');

ALTER TABLE "student_profiles"
  ADD CONSTRAINT "student_profiles_registration_no_format" CHECK ("registration_no" ~ '^[0-9]{6,12}$'),
  ADD CONSTRAINT "student_profiles_class_roll_positive" CHECK ("class_roll" IS NULL OR "class_roll" > 0);

-- Semesters: valid year/term, sensible dates, one active term per batch.
ALTER TABLE "semesters"
  ADD CONSTRAINT "semesters_year_level_range" CHECK ("year_level" BETWEEN 1 AND 4),
  ADD CONSTRAINT "semesters_term_range" CHECK ("term" BETWEEN 1 AND 2),
  ADD CONSTRAINT "semesters_dates_ordered" CHECK ("end_date" > "start_date");

CREATE UNIQUE INDEX "semesters_one_active_per_batch"
  ON "semesters" ("batch_id") WHERE "status" = 'ACTIVE';

-- Courses and offerings: canonical code, valid credits.
ALTER TABLE "courses"
  ADD CONSTRAINT "courses_code_format" CHECK ("code" ~ '^[A-Z]{2,6} [0-9]{3}[A-Z]?$'),
  ADD CONSTRAINT "courses_title_not_blank" CHECK (btrim("title") <> ''),
  ADD CONSTRAINT "courses_credits_range" CHECK ("credits" > 0 AND "credits" <= 20),
  ADD CONSTRAINT "courses_year_level_range" CHECK ("year_level" IS NULL OR "year_level" BETWEEN 1 AND 4),
  ADD CONSTRAINT "courses_term_range" CHECK ("term" IS NULL OR "term" BETWEEN 1 AND 2);

ALTER TABLE "course_offerings"
  ADD CONSTRAINT "course_offerings_credits_range" CHECK ("credits" > 0 AND "credits" <= 20);

-- At most one primary teacher per offering.
CREATE UNIQUE INDEX "offering_teachers_one_primary"
  ON "offering_teachers" ("offering_id") WHERE "is_primary";

-- A student holds at most one current CR assignment per batch.
CREATE UNIQUE INDEX "class_representatives_one_current"
  ON "class_representatives" ("student_id", "batch_id") WHERE "revoked_at" IS NULL;

ALTER TABLE "class_representatives"
  ADD CONSTRAINT "class_representatives_revoked_after_assigned"
  CHECK ("revoked_at" IS NULL OR "revoked_at" >= "assigned_at");

-- Enrolment: withdrawn rows carry a withdrawal time, enrolled rows do not.
ALTER TABLE "enrollments"
  ADD CONSTRAINT "enrollments_withdrawn_consistent"
  CHECK (("status" = 'WITHDRAWN') = ("withdrawn_at" IS NOT NULL));

ALTER TABLE "rooms"
  ADD CONSTRAINT "rooms_code_not_blank" CHECK (btrim("code") <> ''),
  ADD CONSTRAINT "rooms_capacity_positive" CHECK ("capacity" > 0);

-- Audit history is append-only: nobody, including the application, may
-- change or remove an entry once it is written.
CREATE FUNCTION "audit_logs_reject_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_reject_change"();
