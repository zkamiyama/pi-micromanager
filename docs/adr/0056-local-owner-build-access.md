# 0056. Local-owner build access

**Accepted. Applies on upgrade to trusted local-owner hosts.** Amends [0017](0017-production-trust-boundaries.md), [0020](0020-local-owner-durable-product.md) and [0054](0054-owner-project-checks.md).

## Why

The local owner delegates dependency setup and builds. The former shell could neither resolve a public package address nor use the service's build configuration. A one-shot committed project check was not a suitable replacement for interactive preparation.

## Decision

| Execution | Network and environment |
| --- | --- |
| Local-owner implementation shell, repository suite, focused RED and GREEN test | Share the host network namespace and inherit the service process environment. Keep Bubblewrap workspace mounts, Git metadata masking and existing read-only phases. |
| Trusted owner project script | Already runs on the host. Inherit the service environment, not a short list of settings. Use the original interpreter and normalized tool search path. |
| Strict production, isolated file readers, search, proof, fingerprints and preflight | The build change confers no access here. Retain isolated namespaces and minimal environments. |
| Broker, Git probes and publication | No new authority or environment delegation. Retain existing checks. |

Build access is the default for the **host profile**, independent of the graph's local Git approval mode. A workflow, model or text instruction cannot switch a strict host into this profile. Access follows the executing host on restart, including for a parked worker. Existing explicit task restrictions still apply. There is no change to the QC gate, previous measurements, retry limits, worktree checks, deadlines or uncertain execution rules.

Variables pass through process inheritance, not argument lists or a persisted environment map. The shell prepends the mounted Node runtime to PATH; its bundled npm and npx are available when installed with that distribution. Shell startup, the current directory and normal interpreter semantics still apply. A fresh Node test runner clears the parent runner's internal NODE_TEST_CONTEXT marker to avoid a recursive zero-test exit. A project script uses Node first and canonical absolute PATH entries. The sandbox does not mount the host home, Git metadata or arbitrary paths named in variables. Resolver and public CA files are read-only. Installed binaries, proxy settings and DNS must work on the execution host; there is no unsandboxed fallback.

## Deployment and exposure

Trust the repository, agent, test code, package sources and every install hook. **Any inherited variable, including a token or password, is readable by build code.** It can contact the Internet, private networks and host loopback, and can disclose data in output or requests. Git command checks prevent common mistakes, not arbitrary network effects. Network access is not permission to push, publish or deploy. Use a dedicated environment with no unwanted secrets or publication credentials. Apply OS-level controls or keep strict production for untrusted work. Do not dump variables into logs, model messages or evidence.

A service inherits from its launcher, not the terminal that sent a request. Set required SDK and WSL variables on the service before starting it. Do not fabricate a distribution or reuse an unverified interop socket. Validate both the distribution projection and an actual host-tool invocation. An inherited Windows path alone cannot make a Windows process runnable inside a mount namespace.

## Evidence

Exercise both policy branches against a local socket, synthetic variables, a hidden host marker, masked Git metadata, an independent nested test runner, and a real parked owner session across restart. Verify the host script sees the same synthetic inputs but Git probes do not. Loopback tests alone cannot establish public DNS, CA trust, upstream availability, Windows SDK discovery or correctness of a product build.
