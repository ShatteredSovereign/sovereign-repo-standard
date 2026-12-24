# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 1327.51 | 58.41 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 28.61 | 63.26 | passed=false, score=92/100 (1 failed) |
| Large synthetic repo (1,000 src files) | 241.24 | 96.13 | passed=false, score=92/100 (1 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 100.46 | 96.13 | passed=false, score=88/100 (3 failed) |
| Concurrent batch (10 parallel audits) | 127.14 | 100.88 | 10 reports, all passed=false |
| scanUntrustedText (100 KiB hostile ReDoS + Unicode) | 38.13 | 100.88 | safe=false, findings=2, stripped=1 |
