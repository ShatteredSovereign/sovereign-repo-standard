# Benchmark & Stress Report

- **Node.js:** v22.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 1535.00 | 63.55 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 31.55 | 67.78 | passed=false, score=92/100 (1 failed) |
| Large synthetic repo (1,000 src files) | 251.68 | 71.77 | passed=false, score=92/100 (1 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 83.32 | 85.69 | passed=false, score=88/100 (3 failed) |
| Concurrent batch (10 parallel audits) | 121.25 | 85.69 | 10 reports, all passed=false |
| scanUntrustedText (100 KiB hostile ReDoS + Unicode) | 32.34 | 77.99 | safe=false, findings=2, stripped=1 |
