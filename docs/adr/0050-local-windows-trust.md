# 0050. Opt a local-owner project into executing project code on Windows

ADR 0049 remains the default. A single-owner WSL installation can instead make a **standing trust decision for a specific project and repository**. This is independent of YOLO. No setting supplied by a DAG, model or repository grants Windows execution. Strict production, planning, QC and final integration cannot request it.

## Authority and risk

This option deliberately trusts arbitrary code in the project's build, tools, libraries and renderer with the privileges of the Windows account. The account's files, network and credentials may be reachable. Pinning a SHA identifies the code; it does **not** make it safe. Do not use this for untrusted contributions. The Linux tool shell is still sandboxed, but that sandbox does not contain the Windows process. No generic remote shell, PowerShell parameters or deployment/publication tools are added. Use a separate build account or retain offline review for untrusted projects. Independent QC remains necessary; results produced by the trusted project are observations, not attestations.

## Configuration

Add `"trustedWindowsProjects": {"example":"/home/owner/windows-trust/example.json"}` to the owner's workspace configuration. Use an owned 0700 directory and 0600 regular file outside Studio, projects and state. The file is a JSON object with **only** the following fields:

- `mode`: the literal `trust-local-windows-project-code`; `project`: the exact registered ID, here `example`.
- `repo`: canonical WSL path of the real Windows-local repository, not the Linux managed branch or a project placeholder.
- `node22`, `materialX`, `prefix`, `control`: canonical paths of the Windows Node 22 executable, MaterialX installation, dependency prefix, and historical control Release directory for the HYB profile.

Start the updated engine with that workspace configuration. On this project, `mm_windows_build` now runs the guarded job for the current committed source and returns an evidence inventory instead of asking an operator to transfer the job. If both settings are present the explicit `trustedWindowsProjects` entry selects execution. Keep `windowsBuildProjects` alone to request offline review instead. Delete the entry and restart to disable it. Withdrawing the private file prevents further admissions, but does not interrupt an active Windows process. No automatic migration or restart of active hosts.

The CLI also supports an independently staged operator job, `node application/windows-worker.mjs local INBOX TICKET JOB_JSON TRUST_FILE`. The private job file names `workspace`, `packet`, `sourceDigest`, `work`, `logs` and `evidence` (see 0049). Use fresh output directories below the trusted repository's `_tmp/` task namespace. An offline qualification is not a live task answer. Exit 1 means failed or incomplete; 2 means measured but the target was missed. Neither means QC passed.

## Fences and limits

The first profile is SCG-0. The guarded entry commands, HYB comparison driver and PID sampler are still pinned. Other project code, including measurement helpers, can change with the commit; bind those hashes in the packet and recheck after transfer and build. The runner pins the Git directory, session, project, task, generation and HEAD, uses a create-once reservation and rechecks authorization between stages. A change or abort prevents returning the result. The parent joins the worker; cancellation does not kill an arbitrary Windows process tree or bypass its monitor. Do not replay a failed or uncertain job. Reconcile before proceeding. Task directories and receipts are retained for review. The backend does not answer owner questions, grant QC, publish or change task state.

The Lean model covers the local admission conjunction, not the OS trust decision, availability of a GPU, job containment, malicious code, or actual completion. Windows hardware qualification is separate from portable tests.

### Live evidence profile update

The trusted local job requires the reviewed PID-bound driver/sampler pair, not the earlier CPU-compatible heartbeat protocol. Preserve each independent live trace and both trial tables. Reject monitoring gaps of 500 ms or more. Require raw replay with `scg_audit.mjs` and compare all nine observed module identities with the embedded bytes before running `scg0_inspect.mjs` against Vulkan 1.4. Use the device-enable evidence from the same trial; scalar-layout support alone is not proof. Keep disassemblies in the task's Windows work directory and import JSON plus assembly digests. Static reachability and instruction comparison do not prove execution or semantic equivalence. Only project-trusted jobs execute these postprocessors. The reviewed offline transport keeps its original pins. Old offline results cannot qualify a different commit or generation. A failed stage is a failed observation, not authorization for another execution of the same ticket.

### Failure observations, not new authority

The reviewed driver+sampler versions are inseparable pairs. A nonzero exit may be reported on the private channel before the worker disconnects. This event always fails the trial. It confers no sample, exit confirmation, retry, measurement or QC credit. A trusted failed HYB job can carry a bounded observation in `outcome.json`: match one failure file, its request hash, series, side, mode, binary, layer, watchdog PID and available telemetry. Emit only numbers, hashes and known Vulkan startup codes, not raw stderr, paths or model instructions. Unavailable or contradictory data stays unverified. A reported Vulkan memory error alone does not establish physical memory exhaustion. The older offline transport does not export renderer diagnostics.

A local pre-launch pin refusal needs a dedicated stage exit plus its own single-use marker, no Windows claim and a valid authority fence. It produces only a failed observation. Missing evidence or uncertain process status still requires reconciliation. Do not rewrite earlier receipts, replay jobs or infer owner permission from diagnostics.

### Staged launch and expanded audit

One additional exact Git-blob pair is admitted for the trusted local profile only. The controller copies all six executable images before their dependencies, checks the isolated runtime and application cache, and gives the Vulkan loader a verified absolute Windows observer path. There is no renderer warm-up, fixed startup delay, relaxed sampling threshold or retry. A monotonic Start-return marker distinguishes a blocked launch from a delay reporting the PID. It is not a live measurement. All earlier pair and offline restrictions remain in force.

Bind the CMake cache by its original bytes, normalizing separators only for setting comparisons. For the staged pair the raw audit is not merely a pair summary. Require exact equality with the nine on/off comparisons, the build and link identity, both result hashes, 36 monitor summaries and nine separately inspected module reports. The SDK validates the copied module as well as the generated input. Compare both paths in their respective roles; do not discard the extra fields or accept a legacy summary. Neither the module comparison nor a loader-only probe proves actual paths or semantic equivalence. A change to the inputs requires fresh authorization and a fresh build; never relabel old receipts.
