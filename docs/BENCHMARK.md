# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 12.94 | 8.90 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 1.72 | 6.46 | passed=true, score=95/100 (0 failed) |
| Large synthetic repo (1,000 src files) | 6.28 | 6.46 | passed=true, score=95/100 (0 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 13.03 | 7.09 | passed=false, score=86/100 (2 failed) |
| Concurrent batch (10 parallel audits) | 11.71 | 7.28 | 10 reports, all passed=true |
