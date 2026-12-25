# Project documentation

The [main SRS v2.1](requirements/SRS.md) is the source of truth for requirements, design diagrams, data, user documentation, tests, acceptance and the 15 December 2026 real-environment go-live. Implementation progress is recorded separately; a source-code pointer or passing foundation test is not full requirement acceptance.

The same SRS v2.1 is available in [Thai](requirements/SRS-TH.md) and [English](requirements/SRS.md). The Thai edition translates the complete document while retaining the same IDs, values, tables, links and English diagrams/formulas. Both editions represent the same requirements baseline; future requirement changes must update both together.

| Document | Use |
|---|---|
| [Main SRS](requirements/SRS.md) | Required final system and acceptance baseline |
| [Integration plan](plans/INTEGRATION-PLAN.md) | Current implementation progress, remaining work and SRS refinements to implement |
| [Development](guides/DEVELOPMENT.md) | Run the UI/API and relevant checks |
| [Local development](guides/LOCAL-DEVELOPMENT.md) | Set up the local database and run the API/frontend in separate terminals |
| [API](guides/API.md) | Existing endpoints, authentication and server contracts |
| [Database](guides/DATABASE.md) | Local PostgreSQL/PostGIS setup and migrations |
| [Deployment](guides/DEPLOYMENT.md) | Production stack, configuration preflight, cutover and rollback |
| [New municipality (Thai)](guides/NEW-MUNICIPALITY.md) | Checklist, setup order and handover contents for a municipality or the deploying company |
| [Operations (Thai)](guides/OPERATIONS.md) | Daily checks, backup/restore, routing data, LINE delivery, passwords, secrets, releases, incidents |
| [Release notes (Thai)](guides/RELEASE-NOTES.md) | What changed in each version, for the municipality and the installing company |
| [User guide (Thai)](guides/USER-GUIDE.md) | Citizen/caregiver, dispatcher, driver and administrator instructions |
| [LINE setup](guides/LINE-SETUP.md) | Private configuration and live integration prerequisites |
| [Maps](guides/MAPS.md) | Map/search/navigation implementation and provider considerations |
| [UI baseline](design/UI-BASELINE.md) | Preserve the current final UI and add only required missing controls |

Preserved source records: [earlier SRS v1.3](requirements/SRS-Complete-Official-EN.md), [production decisions](requirements/PRODUCTION-INPUTS.md), and [original requirements/use cases/flows](../reference_files/). These remain provenance; the main SRS governs current decisions.

Obsolete archive reviews, prototype design notes and duplicate status/handoff documents have been removed. Keep current requirements in the SRS and implementation progress in the integration plan rather than creating competing status documents.
