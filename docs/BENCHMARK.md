# Benchmark & Stress Report

- **Node.js:** v24.24.0
- **Platform:** linux (x64)
- **Reproduce:** `npm run build && npm run benchmark`

| Scenario | Elapsed (ms) | Heap (MiB) | Result |
| --- | ---: | ---: | --- |
| Self-audit (sovereign-repo-standard) | 159.04 | 14.05 | passed=true, score=100/100 (0 failed) |
| Small synthetic repo (20 src files) | 6.76 | 16.40 | passed=true, score=98/100 (0 failed) |
| Large synthetic repo (1,000 src files) | 92.09 | 22.10 | passed=true, score=98/100 (0 failed) |
| Hostile repo (2 MiB YAML, symlink escape & loop) | 30.07 | 32.57 | passed=false, score=93/100 (2 failed) |
| Concurrent batch (10 parallel audits) | 40.22 | 32.57 | 10 reports, all passed=true |
| scanUntrustedText (100 KiB hostile ReDoS + Unicode) | 30.16 | 27.39 | safe=false, findings=2, stripped=1 |
