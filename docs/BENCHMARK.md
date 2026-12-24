# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 1462.58 | 117.50 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 60.32 | 123.52 | passed=false, score=92/100 (1 failed) |
| Large synthetic repo (1,000 src files) | 248.30 | 123.52 | passed=false, score=92/100 (1 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 87.91 | 122.09 | passed=false, score=88/100 (3 failed) |
| Concurrent batch (10 parallel audits) | 118.94 | 126.62 | 10 reports, all passed=false |
| scanUntrustedText (100 KiB hostile ReDoS + Unicode) | 30.24 | 126.62 | safe=false, findings=2, stripped=1 |
