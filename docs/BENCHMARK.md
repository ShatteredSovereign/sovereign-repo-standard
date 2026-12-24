# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 48.93 | 8.28 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 3.31 | 9.74 | passed=true, score=97/100 (0 failed) |
| Large synthetic repo (1,000 src files) | 52.10 | 9.74 | passed=true, score=97/100 (0 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 20.47 | 9.21 | passed=false, score=92/100 (2 failed) |
| Concurrent batch (10 parallel audits) | 19.40 | 9.34 | 10 reports, all passed=true |
