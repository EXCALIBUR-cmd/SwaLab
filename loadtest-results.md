# SwaLab load test

2026-12-16T19:56:01.277Z · http://localhost:3000 · 20 concurrent connections · 20 s per scenario · 40 orders

| Scenario | Requests/s | p50 ms | p97.5 ms | p99 ms | Requests | Errors | Non-2xx |
|---|---|---|---|---|---|---|---|
| Patient tracking page (polling with ETag) | 39 | 486 | 774 | 954 | 780 | 0 | 719 |
| Staff board refresh (technician, background) | 11 | 1546 | 3190 | 3212 | 220 | 0 | 0 |
| Tube scans (transaction + audit chain each) | 7 | 2614 | 5789 | 6004 | 130 | 0 | 0 |

Non-2xx on the tracking page are 304 Not Modified (the ETag working), which is expected.
