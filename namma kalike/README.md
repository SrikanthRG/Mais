# Namma Kalike

Namma Kalike is a unified academic portal powered by a React/Vite single-page frontend, a Node.js/Express API, and persistent SQLite storage.

## Run with Docker

Install Docker Desktop, then from the project directory run for local testing:

```powershell
$env:JWT_SECRET = "replace-this-with-a-long-random-secret"
docker compose up --build -d
```

Open the portal at <http://localhost:5173>. The API health check is at <http://localhost:3000/api/health>.

SQLite is stored in the `sqlite-data` Docker volume. The curriculum catalog (`backend/curriculum-data.js`) is imported into SQLite on startup across Bachelor’s and Master’s programs and all four faculties, with automatic idempotent deduplication across academic and service records. Demo-account seeding is idempotent and creates sample cohorts in each faculty. With demo accounts enabled, every curriculum subject is assigned to an active lecturer from the same faculty, with subjects distributed to keep lecturer workloads balanced.

For local testing, use one of these demo accounts:

| Role | Portal ID | Password |
| --- | --- | --- |
| Student | `4NK25IM001` or `4NK25IM002` | `student123` |
| Lecturer | `BLEC001` or `MLEC001` | `lecturer123` |
| Admin | `ADMIN001` | `admin123` |

The historical student accounts (`2NK26` and `4NK26` IDs) use `stu@1234`; demo student suffixes are `002`–`010` for Informatics and `002`–`011` for the other faculties. The 39 faculty lecturers (`IM-LEC-002`–`010`, `MC-LEC-001`–`010`, `AU-LEC-001`–`010`, and `EC-LEC-001`–`010`) use `lec@1234`. All demo passwords are for local testing only.

For production, do not use the local-testing startup above. Set a strong `JWT_SECRET` and disable demo seeding before the first start, then create the first administrator with a unique ID, name, and password of at least 12 characters:

```powershell
$env:JWT_SECRET = "replace-this-with-a-long-random-secret"
$env:SEED_DEMO_ACCOUNTS = "false"
docker compose up --build -d
docker compose exec api node backend/server.js create-admin ADM001 "Portal Administrator" "use-a-unique-password-here"
```

Public information inquiries (`/request-information`) and role-based authentication (`/login`) are integrated directly into the portal and stored in SQLite.

## Portal architecture

The React SPA serves the public landing page (`/`), admissions information request (`/request-information`), login (`/login`), and role-based workspaces for Students, Lecturers, and Administrators — including dashboards, curriculum, elective choices, registrations, timetable, attendance, marks, feedback, support requests, staff leave requests, files, profile/password management, account administration, and institutional settings (`GET/PATCH /api/settings`). API-managed changes are validated and persisted in SQLite; passwords are salted and hashed by the API.

### Academic database entities (“nodes”)

The application uses relational SQLite tables rather than a graph database. Its main entities and connections are:

- **Account** (`accounts`): student, lecturer, and administrator profiles; student degree and faculty details are stored here.
- **Course / subject** (`curriculum_courses`): each curriculum subject, including its faculty, degree level, semester, and position.
- **Teaching assignment** (`lecturer_course_assignments`): connects one course to at most one lead lecturer. Demo seeding assigns each subject to an active lecturer from the same faculty.
- **Course registration** (`registrations`): connects a student to a chosen course and stores the assigned lecturer, so the student–course–lecturer relationship is explicit.
- **Elective selection** (`elective_selections`): connects a student to two chosen electives for a semester.
- **Timetable entry** (`timetable_entries`): schedules a course for a faculty and semester and can reference a lecturer.
- **Attendance** (`attendance`) and **mark** (`marks`): connect a student, lecturer, and course for academic records.
- **Feedback** (`feedback`) and **file submission** (`file_submissions`): connect student accounts to their submitted records.
- **Support ticket** (`support_tickets`): connects a requester account to a support request.
- **Leave request** (`leave_requests`): connects a lecturer to a leave request.

The administrator’s **Accounts** page retains lecturer subject assignment editing; assignments are stored in the normalized teaching-assignment table. Administrators can inspect the complete subject-to-lecturer map at `GET /api/teaching-assignments`. Course listings include the assigned lecturer, and course registrations retain the lecturer ID and name.

## Services and persistence

- `frontend`: Vite dev server on port `5173`, with `/api` proxied to the API service.
- `api`: Express API on port `3000`.
- SQLite: embedded in the API container and persisted in the named `sqlite-data` volume.

## Testing

Run the focused API tests in the API container:

```powershell
docker compose up --build -d
docker compose exec api npm --prefix backend test
```

Build the React frontend inside the running frontend container:

```powershell
docker compose exec frontend npm run build
```

The tests run against the live API and cover student login/profile access, role isolation, password verification, lecturer login without a degree assignment, elective validation, balanced demo cohorts, course-to-lecturer assignments, populated demo academic tabs, and the lecturer reference stored with course registrations. Browser localStorage is not used for authentication or academic data in the React portal or core API workflows.

Stop the containers with `docker compose down`. Remove the database volume and all stored data only when intended, with `docker compose down -v`.
