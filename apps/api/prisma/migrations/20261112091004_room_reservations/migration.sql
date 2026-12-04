-- CreateEnum
CREATE TYPE "reservation_purpose" AS ENUM ('EXAM', 'EVENT', 'MEETING', 'SEMINAR', 'WORKSHOP', 'CLASS', 'OTHER');

-- CreateEnum
CREATE TYPE "reservation_status" AS ENUM ('ACTIVE', 'RELEASED');

-- CreateTable
CREATE TABLE "room_reservations" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "purpose" "reservation_purpose" NOT NULL,
    "is_official" BOOLEAN NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "batch_id" UUID,
    "section" TEXT NOT NULL DEFAULT '',
    "offering_id" UUID,
    "reserved_by_id" UUID NOT NULL,
    "status" "reservation_status" NOT NULL DEFAULT 'ACTIVE',
    "released_at" TIMESTAMPTZ(3),
    "released_by_id" UUID,
    "release_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "room_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "room_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "class_session_id" UUID,
    "reservation_id" UUID,

    CONSTRAINT "room_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "room_reservations_room_id_starts_at_idx" ON "room_reservations"("room_id", "starts_at");

-- CreateIndex
CREATE INDEX "room_reservations_date_idx" ON "room_reservations"("date");

-- CreateIndex
CREATE INDEX "room_reservations_batch_id_starts_at_idx" ON "room_reservations"("batch_id", "starts_at");

-- CreateIndex
CREATE INDEX "room_reservations_reserved_by_id_idx" ON "room_reservations"("reserved_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "room_bookings_class_session_id_key" ON "room_bookings"("class_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "room_bookings_reservation_id_key" ON "room_bookings"("reservation_id");

-- CreateIndex
CREATE INDEX "room_bookings_room_id_starts_at_idx" ON "room_bookings"("room_id", "starts_at");

-- AddForeignKey
ALTER TABLE "room_reservations" ADD CONSTRAINT "room_reservations_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_reservations" ADD CONSTRAINT "room_reservations_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_reservations" ADD CONSTRAINT "room_reservations_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "course_offerings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_reservations" ADD CONSTRAINT "room_reservations_reserved_by_id_fkey" FOREIGN KEY ("reserved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_reservations" ADD CONSTRAINT "room_reservations_released_by_id_fkey" FOREIGN KEY ("released_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_class_session_id_fkey" FOREIGN KEY ("class_session_id") REFERENCES "class_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "room_reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────
-- Hand-written rules.
-- ─────────────────────────────────────────────────────────────────────

ALTER TABLE "room_reservations"
  ADD CONSTRAINT "room_reservations_times" CHECK ("starts_at" < "ends_at"),
  -- A reservation lies within its (department-local) date.
  ADD CONSTRAINT "room_reservations_on_its_date" CHECK (
    ("starts_at" AT TIME ZONE 'Asia/Dhaka')::date = "date"
    AND ("ends_at" AT TIME ZONE 'Asia/Dhaka')::date = "date"
  ),
  ADD CONSTRAINT "room_reservations_title_not_blank" CHECK (btrim("title") <> ''),
  ADD CONSTRAINT "room_reservations_section_format" CHECK ("section" = '' OR "section" ~ '^[A-Z]$'),
  ADD CONSTRAINT "room_reservations_class_has_batch" CHECK ("purpose" <> 'CLASS' OR "batch_id" IS NOT NULL),
  ADD CONSTRAINT "room_reservations_release_recorded" CHECK (
    ("status" = 'RELEASED') = ("released_at" IS NOT NULL)
  );

ALTER TABLE "room_bookings"
  ADD CONSTRAINT "room_bookings_times" CHECK ("starts_at" < "ends_at"),
  ADD CONSTRAINT "room_bookings_one_source" CHECK (num_nonnulls("class_session_id", "reservation_id") = 1),
  -- PRD section 10: nothing can hold a room that something else holds at the
  -- same time, whether a class or a reservation, however requests interleave.
  ADD CONSTRAINT "room_bookings_no_overlap"
    EXCLUDE USING gist ("room_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&);

-- room_bookings mirrors what holds a room. Rows go away with their source
-- through the cascading foreign keys; these triggers handle inserts and changes.
CREATE FUNCTION "room_bookings_sync_class_session"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'SCHEDULED' AND NEW."room_id" IS NOT NULL THEN
    INSERT INTO "room_bookings" ("room_id", "starts_at", "ends_at", "class_session_id")
    VALUES (NEW."room_id", NEW."starts_at", NEW."ends_at", NEW."id")
    ON CONFLICT ("class_session_id") DO UPDATE
      SET "room_id" = EXCLUDED."room_id", "starts_at" = EXCLUDED."starts_at", "ends_at" = EXCLUDED."ends_at";
  ELSE
    DELETE FROM "room_bookings" WHERE "class_session_id" = NEW."id";
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "class_sessions_room_booking"
  AFTER INSERT OR UPDATE OF "status", "room_id", "starts_at", "ends_at" ON "class_sessions"
  FOR EACH ROW EXECUTE FUNCTION "room_bookings_sync_class_session"();

CREATE FUNCTION "room_bookings_sync_reservation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'ACTIVE' THEN
    INSERT INTO "room_bookings" ("room_id", "starts_at", "ends_at", "reservation_id")
    VALUES (NEW."room_id", NEW."starts_at", NEW."ends_at", NEW."id")
    ON CONFLICT ("reservation_id") DO UPDATE
      SET "room_id" = EXCLUDED."room_id", "starts_at" = EXCLUDED."starts_at", "ends_at" = EXCLUDED."ends_at";
  ELSE
    DELETE FROM "room_bookings" WHERE "reservation_id" = NEW."id";
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "room_reservations_room_booking"
  AFTER INSERT OR UPDATE OF "status", "room_id", "starts_at", "ends_at" ON "room_reservations"
  FOR EACH ROW EXECUTE FUNCTION "room_bookings_sync_reservation"();

-- Classes already scheduled.
INSERT INTO "room_bookings" ("room_id", "starts_at", "ends_at", "class_session_id")
SELECT "room_id", "starts_at", "ends_at", "id"
FROM "class_sessions"
WHERE "status" = 'SCHEDULED' AND "room_id" IS NOT NULL;
