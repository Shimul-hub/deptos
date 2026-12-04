-- CreateTable
CREATE TABLE "routine_entry_teachers" (
    "entry_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,

    CONSTRAINT "routine_entry_teachers_pkey" PRIMARY KEY ("entry_id","teacher_id")
);

-- CreateIndex
CREATE INDEX "routine_entry_teachers_teacher_id_idx" ON "routine_entry_teachers"("teacher_id");

-- AddForeignKey
ALTER TABLE "routine_entry_teachers" ADD CONSTRAINT "routine_entry_teachers_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "routine_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_entry_teachers" ADD CONSTRAINT "routine_entry_teachers_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "teacher_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

