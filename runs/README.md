# TestGarden | Night Shift evidence

[Download the 80-second video](https://raw.githubusercontent.com/Luckyy05/-testgarden-nightshift/nightshift-evidence/runs/TestGarden.mp4) · [Source](https://github.com/Luckyy05/-testgarden-nightshift/tree/1aeab2b8e37200b23bc718a90cef8652cba4a0d8) · [SonarQube](https://sonarcloud.io/summary/overall?id=Luckyy05_testgarden-nightshift&branch=main)

The workflow completed all 67 isolated mutation experiments. Original tests caught 44 changes, generated tests caught another 17 and six survived both suites. [Mutation journal](shift/events.jsonl)

The [boundary probe log](probes/run.jsonl) contains 134.8 million comparisons across interrupted sessions. The six consecutive hours of unattended execution were **not achieved**. The [video](TestGarden.mp4) is a replay from records and source excerpts, without live Tirion footage.

The [recovery trace](recovery-1nal_m6a/runs/m3-evidence.jsonl) shows three saved modules skipped after restart and twelve unique results. See the [recovery summary](recovery-1nal_m6a/recovery.json) and [campaign summary](release/summary.json).
