# Luna retry rehearsal, 2026-12-21

This small live check exercises the retry path in ADR 0027. It cannot establish average savings or a causal effect on cache hits.

## Procedure

Use independent temporary Studio state and projects, the OpenAI gpt-6-luna profile, Low implementation and High QC. Run one task with three attempts available. Ask for a signed integer doubling function and tests covering positive, negative and zero inputs. In each disposable build override only the first implementation assignment to request a working initial draft with a positive example alone. This creates a review opportunity. Leave the actual host verification, QC prompts, model verdicts and retry logic in place. The fixture grants only pending local Git decisions through Home. Never publish these projects.

Measure the whole task from the first run creation to the last sealed run update. Aggregate the durable model usage rows across every attempt. The USD field is the SDK estimate. Cache share is the fraction of input tokens counted as cache reads. Each reported request has a measurement. Cache writes were zero. Project state was isolated, provider-side caches were not controlled.

## Results in launch order

| Version | QC rounds | Requests | Uncached input | Cached input | Output | Cache share | Estimate USD | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline 53b4d82 | 2 | 28 | 12,066 | 55,426 | 2,579 | 82.12% | 0.00305036 | 129.4 |
| Prototype | 3 | 39 | 17,771 | 69,141 | 4,431 | 79.55% | 0.00468401 | 206.7 |
| Revised 6571fd8 | 2 | 28 | 11,930 | 49,792 | 2,996 | 80.67% | 0.00318892 | 127.3 |
| Baseline 53b4d82 repeat | 2 | 27 | 12,392 | 51,548 | 3,012 | 80.62% | 0.00326068 | 130.6 |

The prototype fixed negative coverage but missed zero. QC caught this and required a third attempt. The revision explicitly instructs the writer to check every failed subcase together. It covered both missing cases on the first retry. The prototype run also preceded direct dependency lookup, which this one-node task cannot exercise.

Every final implementation passed independent checks for all integers from -1000 through 1000. In disposable copies, every final test suite detected each of three separately injected errors affecting positive, negative or zero input. The revised cost fell between the two baseline measurements. There is no demonstrated cache or cost improvement on this workload.

Neither experimental run called mm_history. The task was too short to assess long-context eviction. The SDK fixture verifies lookup with a simulated provider, and deterministic tests exercise cache price thresholds. A larger paired study should include long tool outputs and evidence only available several attempts back. The prototype and revision are different treatments and should not be pooled.
