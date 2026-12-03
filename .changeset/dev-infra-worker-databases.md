---
---

Give each vitest worker a postgres database of its own, run the test postgres in memory without `fsync`, and add `DEV_INFRA=native` to use the postgres at `DB_TEST_POSTGRES_URL` even when docker is available
