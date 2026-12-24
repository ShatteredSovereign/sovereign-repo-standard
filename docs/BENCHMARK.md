# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 12.29 | 8.94 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 1.50 | 6.47 | passed=true, score=95/100 (0 failed) |
| Large synthetic repo (1,000 src files) | 6.28 | 6.48 | passed=true, score=95/100 (0 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 12.23 | 7.30 | passed=false, score=86/100 (2 failed) |
| Concurrent batch (10 parallel audits) | 10.39 | 7.49 | 10 reports, all passed=true |
