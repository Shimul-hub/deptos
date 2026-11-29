# Department Academic Management & Collaboration Platform

A web platform for the CSE Department, SUST: routine, classrooms, attendance, results,
materials, assignments, notices, polls and the academic archive in one place.

- Requirements: `Department Academic Management Platform.pdf`
- Build plan and progress: [PROJECT_PLAN.md](PROJECT_PLAN.md)

## Run it locally

Requires Node.js 22.12 or newer. Nothing else needs to be installed; PostgreSQL is
downloaded by npm and runs from inside this folder.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173.

`npm run dev` creates `.env` on first run, starts PostgreSQL on port 5433, applies database
migrations, and runs the API (port 4000) and the web app (port 5173) with live reload.
Press Ctrl+C to stop everything.

## Demo accounts

`npm run db:seed` loads a sample department and activates five accounts so each role can be
tried at once. They all use the password stored as `SEED_DEMO_PASSWORD` in your `.env` file.

| E-mail                            | Role                                          |
| --------------------------------- | --------------------------------------------- |
| `farhana.rahman@sust.example`     | Head of department: teacher and administrator |
| `tanvir.hossain@sust.example`     | Technical administrator                       |
| `sadia.islam@sust.example`        | Teacher                                       |
| `2021331001@student.sust.example` | Student and Class Representative, CSE 2021    |
| `2021331002@student.sust.example` | Student, CSE 2021                             |

Every other seeded person is "pending" and must activate first: open
http://localhost:5173/activate, enter their e-mail (for example
`2021331005@student.sust.example`), then open the link from the development outbox at
http://localhost:5173/dev/outbox. In development no e-mail is really sent.

## Loading real data

The sample department is fictional. To work with the department's real lists instead:

1. Empty the database (this deletes the sample data): `npm run db:reset -- --yes`
2. Create your administrator: `npm run admin:create -- --email you@example.com --name "Your Name"`,
   then open the printed link to choose a password.
3. Sign in, open **Users → Import list**, and upload each class list (.xlsx or .csv). The
   import shows what every row will do before anything is saved, and can create the batch.
4. Open **Course catalogue → Import course distribution** and upload the course distribution
   (`Courses.xlsx`).
5. On each semester page, set the start and end dates, mark it running, and enrol the batch.
6. Load the weekly routine from the routine sheets. Without `--apply` it only prints what it
   read, what it corrected and what it left out:

   ```bash
   npm run routine:load -- --batches Student.xlsx --teachers Teacher.xlsx
   npm run routine:load -- --batches Student.xlsx --teachers Teacher.xlsx --apply
   ```

   Every class goes through the same clash checks as the Routine builder. Add `--replace` to
   load a corrected sheet over the classes already there.

   The routine is taken as the current word on who teaches what: where it names our teachers
   for every class of a course, those become the course's teachers, replacing the ones from
   the course distribution. The report lists each such change before anything is saved.

7. If the semester is already running, fill in the classes of the days already past (from the
   semester's start to yesterday, as the routine has them): `npm run routine:fill-past`.
8. Students without a section get one from their registration number (last three digits odd →
   A, even → B): `npm run students:sections`. The student import does the same when the list
   has no section column. A section already on record is never changed.

Spreadsheets in the project folder are ignored by git so real student data is never committed.

## Uploaded files

Course materials and other uploads are kept in the `storage/` folder (`STORAGE_DIR` in
`.env`), which git ignores. Back it up together with the database. Files are only ever
served through the app, after checking that the person may see them.

## Notifications, browser push and the installable app

- Class changes and extra classes reach the people concerned at once in the app (bell,
  banner, notification centre). Each person chooses under **Notifications → Notification
  settings** which of them also come as browser notifications, which arrive even with the
  app closed.
- The "Tomorrow's classes" message goes out every day at 11:00 PM (Dhaka time) while the
  server runs. Administrators can send it now from the same settings, or with
  `npm run digest -- --date 2026-11-15`. Each person gets one message per day.
- Browser push needs the VAPID key pair in `.env`; `npm run dev` creates it on first run.
  Push works on `http://localhost` and, once deployed, only over HTTPS. Use Chrome, Edge or
  Firefox; on an iPhone, add the app to the Home Screen first.
- The app can be installed from the browser (the install icon in the address bar, or "Add
  to Home Screen" on a phone). `node scripts/make-icons.mjs` redraws its icons.

## Commands

| Command                                                              | What it does                                                                                                             |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                                                        | Start database, API and web app                                                                                          |
| `npm run db:start`                                                   | Start only the database                                                                                                  |
| `npm run db:migrate -- --name <name>`                                | Create and apply a migration after a schema change (database must be running)                                            |
| `npm run db:studio`                                                  | Browse the database in Prisma Studio (database must be running)                                                          |
| `npm run db:seed`                                                    | Load the sample department (safe to run again; never duplicates or overwrites)                                           |
| `npm run admin:create -- --email you@example.com --name "Your Name"` | Create an administrator and print a link to choose the password                                                          |
| `npm run routine:load -- --batches <file> --teachers <file>`         | Read the weekly routine from routine sheets; add `--apply` to save it (see “Loading real data”)                          |
| `npm run digest -- [--date 2026-11-15]`                              | Send the "Tomorrow's classes" message now (normally sent at 11 PM)                                                       |
| `npm run routine:fill-past`                                          | Fill in past class days of running semesters from the weekly routine                                                     |
| `npm run students:sections`                                          | Give students without a section the one their registration number says                                                   |
| `npm run db:reset -- --yes`                                          | Delete everything in the development database and load only the essentials (add `--sample` for the fictional department) |
| `npm test`                                                           | Run automated tests in a separate `damp_test` database (server must be running)                                          |
| `npm run typecheck`                                                  | Type-check all packages                                                                                                  |
| `npm run lint`                                                       | Lint all code                                                                                                            |
| `npm run format`                                                     | Format all code                                                                                                          |

## Layout

```
apps/api          Express REST API, Prisma schema and migrations
apps/web          React web app (Vite, Tailwind CSS)
packages/shared   Types and validation rules used by both
scripts           Local development tooling (database, dev runner)
.data             Local PostgreSQL data (not committed)
```
