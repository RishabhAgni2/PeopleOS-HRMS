# Performance

No response-time, throughput, concurrency or memory measurements have been captured. The target in the master prompt (warm ordinary CRUD P95 under 500 ms for pilot load) is a provisional target only, not a verified result.

Current helpful limits include Express JSON body size 1 MB, a global rate limit, employee list limit 250, attendance history limit 90, report limit 300, and indexes on common tenant/date lookups. Pagination is incomplete and several list endpoints need consistent default 25 / maximum 100 bounds.

For the free-tier pilot, retain a single Prisma client, low connection limits in the provider URL, bounded date ranges and query result sizes. Measure cold starts separately from warm request latency. Avoid mandatory Redis or paid services. Use `EXPLAIN ANALYZE` only with representative synthetic data on a safe test database.
