# Playwright Failure Analyzer

Explain Playwright test failures with GitHub Copilot, using the same evidence
engine from a local application or CI. Includes a TypeScript library and CLI.

```text
HTML report + trace attachments
  -> playwright-traces-reader
  -> per-attempt evidence and small-model explanations
  -> big-model grouping
  -> JSON evidence and Markdown reports
```

This package does not run tests, start a dashboard, edit test code, publish
artifacts, or create defects. It is not affiliated with Microsoft or the
Playwright team.

## Requirements

- Node.js `^20.19.0 || >=22.12.0 <27`.
- A complete Playwright Test HTML report with traces for the attempts to analyze.
- GitHub Copilot access and available small/big model IDs.
- Normal npm installation, including optional dependencies for the native SDK
  runtime. A global Copilot CLI installation is not needed.

The trace reader owns trace-version compatibility. Missing traces or incomplete
metadata are reported as incomplete coverage, not as a clean test run. Failed
retry attempts remain independent even when the test eventually passes.

## Installation

After the package has been published:

```sh
npm install --save-dev @andrii_kremlovskyi/playwright-failure-analyzer
```

Applications importing the library at runtime should use a production dependency
instead of `--save-dev`.

## CLI

```sh
npx playwright-failure-analyzer analyze \
  --report ./playwright-report \
  --output ./failure-analysis \
  --small-model "<available-model-id>" \
  --big-model "<available-model-id>" \
  --timeout-ms 900000
```

For PowerShell, put the command on one line or use PowerShell continuation syntax.
Quote paths containing spaces.

| Option                          | Behavior                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `--report`                      | HTML report root, containing `index.html`                                            |
| `--output`                      | Parent directory for a fresh `run-*` output; must not overlap the report             |
| `--small-model` / `--big-model` | Required exact model IDs; never silently substituted                                 |
| `--workers`                     | Reader preparation workers, 1-5; default 4                                           |
| `--concurrency`                 | Concurrent attempt analyses; default 3                                               |
| `--timeout-ms`                  | Optional overall deadline, including preparation and AI stages                       |
| `--max-attempts`                | Optional cap in manifest order; omissions make the result partial                    |
| `--context`                     | Optional JSON file, at most 16 KiB, with explicit source/environment/region metadata |
| `--format`                      | `json` (default) or `text`                                                           |

No overall deadline or attempt cap is imposed unless configured. Always set a
deadline shorter than the workflow job timeout in CI. Each attempt request has a
three-minute timeout; grouping/evidence/repair requests each have a ten-minute
timeout. Correction and repair requests can incur additional usage.

Other commands:

```sh
npx playwright-failure-analyzer check-access
npx playwright-failure-analyzer models
npx playwright-failure-analyzer --help
npx playwright-failure-analyzer --version
```

Access/model discovery is not proof that a billable inference request succeeds.
Help/version and verified no-failure runs do not start Copilot.

JSON mode emits one final object to stdout. Count/phase progress is written to
stderr. Tokens are not accepted on the command line. Technical errors and
diagnostics are explicit; inspect the generated result even if the command exits
nonzero.

| Exit code | Meaning                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| 0         | Complete analysis (possibly with warnings) or verified no failures            |
| 1         | Invalid arguments, authentication failure, fatal preparation/output error     |
| 2         | Partial analysis, missing/unknown coverage, source-only fallback, or deadline |
| 130 / 143 | SIGINT / SIGTERM cancellation                                                 |

The CLI's exit code describes analysis, not the original Playwright test result.
Do not use it to turn a failing regression run green.

An optional grouping evidence request or follow-up can fail without making the
analysis incomplete. If coverage and attempt analysis are complete, the grouping
references are valid, and the report was saved, the result stays `complete` and
the CLI exits 0. The grouping remains `partial` (provisional), with a warning in
`summary.md` and full diagnostics in `analysis-result.json`. Missing coverage,
failed/omitted attempts, source-only fallbacks, reference-repair failures, fatal
errors, deadlines, and cancellation retain their non-success behavior.

Malformed optional request fields and failures with empty diagnostic messages
follow this same warning-only behavior. Invalid core grouping JSON or fields
still fail grouping; they are not treated as optional evidence failures.

## Authentication

Resolution order:

1. Explicit library token.
2. `COPILOT_GITHUB_TOKEN`.
3. `GH_TOKEN`.
4. `GITHUB_TOKEN`.
5. Stored local Copilot/GitHub CLI credentials.

CI disables stored-login fallback by default. Local usage supports existing CLI
login; the package never starts an interactive login or stores a supplied token.
Explicit `allowStoredLogin: false` is available for headless library consumers.

The SDK reads local CLI credentials independently of VS Code's sign-in.
Stored-login authentication enables the runtime's OS credential-store access,
including macOS Keychain. Explicit/environment tokens retain the SDK's empty
mode and do not read local login storage. Both paths use the same tool-free,
isolated analysis sessions; signing in does not enable instructions, plugins,
skills, hooks, telemetry, or persistent embedding caches.
On Windows, the isolated runtime preserves both `PATH` and `PATHEXT` so it can
discover `gh.exe` and reuse GitHub CLI authentication.

In GitHub Actions, pass `${{ github.token }}` through `COPILOT_GITHUB_TOKEN` and
grant the job `copilot-requests: write`. Organization-owned repositories require
the **Allow use of Copilot CLI billed to the organization** policy. This does not
require a personal access token. Organization policies, model access, and usage
budgets still apply.

[GitHub's authentication instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli-in-actions)

## Library API

```ts
import { analyzeFailures } from "@andrii_kremlovskyi/playwright-failure-analyzer";

const result = await analyzeFailures({
  reportPath: "/reports/playwright-report",
  outputDir: "/reports/failure-analysis",
  smallModel: "your-small-model-id",
  bigModel: "your-big-model-id",
  authentication: {
    token: process.env.COPILOT_GITHUB_TOKEN,
    allowStoredLogin: false,
  },
  workers: 4,
  concurrency: 3,
  timeoutMs: 900_000,
  onProgress(event) {
    console.log(event.phase);
  },
});

console.log(result.status, result.runDir);
```

CommonJS is also supported:

```js
const {
  analyzeFailures,
} = require("@andrii_kremlovskyi/playwright-failure-analyzer");
```

`AnalysisResult` contains coverage, attempt counts, warnings/errors, grouping
diagnostics, versions, duration, and artifact paths. Complete, partial,
no-failure, and cancelled results are returned. Fatal failures after a run is
allocated throw `FailureAnalysisError`, whose `result` points to retained output.
Earlier input/preparation setup errors can occur before any run is allocated.
Output failures are never disguised as successful analysis.

`context` accepts `source`, `environment`, and `region`. The source defaults to
`{ kind: "cli" }`; environment and region remain absent unless supplied. The
package never derives this context from directory names, test titles, or process
environment variables. Unknown fields, empty/overlong strings, control
characters, invalid source kinds, and invalid workflow-attempt numbers are
rejected before output allocation. `validateAnalysisContext` is also exported
for callers validating their input.

For example, `--context "analysis context.json"` can read:

```json
{
  "source": {
    "kind": "github-actions",
    "repository": "example/tests",
    "runId": "123",
    "runAttempt": 1,
    "commit": "abc123",
    "reportArtifactId": "456"
  },
  "environment": "DEV",
  "region": "NA"
}
```

GitHub source identifiers are optional; include only known values. Workflow run
and artifact IDs are strings; `runAttempt` is a positive safe integer.
The `playwright-reports` source requires `reportUuid` and accepts an optional
`reportName`. Neither source changes the canonical analysis directory name.
Context is persisted in restricted result JSON, not the count-only summary.
Do not put credentials or arbitrary environment snapshots in it.

An `AbortSignal` cancels the high-level runner, stops new work, and shuts down
its owned reader process tree and SDK runtime. Already completed evidence is
retained. Cancellation during preparation can leave incomplete raw evidence
inside that run; it is not a completed manifest.

### Dashboard lifecycle without a second bundle format

Use the same `analyzeFailures` entry point for a dashboard and the CLI. It owns
canonical run allocation, preparation, attempt analysis, grouping, and terminal
result/summary persistence. A dashboard can retain its queue, registration, and
preflight-before-replacement lifecycle:

```ts
await withCopilotAnalysisClient(
  { smallModel, bigModel },
  optionalToken,
  async (client) => {
    // Perform confirmed replacement and report-instance checks after preflight.
    return analyzeFailures({
      reportPath,
      outputDir: reportOwnedAnalysisParent,
      smallModel,
      bigModel,
      client,
      context: {
        source: { kind: "playwright-reports", reportUuid, reportName },
        environment,
        region,
      },
      schedulePreparation: (prepare) => withReportPreparation(prepare),
      onPrepared: ({ runDir, runId, createdAt }) =>
        registerRun({ reportUuid, runDir, runName: runId, createdAt }),
      onProgress,
      signal,
    });
  },
  { signal },
);
```

- A supplied `client` must already have passed the caller's authentication/model
  preflight. It is caller-owned; the runner neither starts a second runtime nor
  closes that client. Do not supply `authentication` together with `client`.
- `schedulePreparation` must invoke the supplied preparation operation exactly
  once and await it. The operation checks cancellation before starting, and the
  engine awaits its own result rather than accepting a replacement manifest
  from the scheduler. This includes empty-manifest preparation for green runs.
  Both hooks receive the effective `AbortSignal` as a second argument. Deadlines
  apply while queued; an operation invoked after cancellation cannot start work.
- `onPrepared` runs after manifest validation and before any model requests. It
  receives the canonical identity and a manifest snapshot; mutating the snapshot
  does not change engine state. Awaited registration failures preserve a failed
  result instead of proceeding with analysis. Registration must settle before
  finalization; asynchronous registration should honor the supplied signal.
- Neither hook authorizes deleting previous output. Confirmation, ownership,
  report-instance checks, database associations, and vault/archive lifecycle
  remain the application's responsibility.
- The application can retain its report UUID in the ownership parent, such as
  `tmp/analysis-<reportUuid>/`, without appending it to the canonical run name.

### Reusing prepared evidence

The existing low-level APIs remain available for applications that only need
attempt evidence and grouping:

```ts
import {
  withCopilotAnalysisClient,
  analyzeRun,
  groupRun,
  isAnalyzableEntry,
  validateManifest,
} from "@andrii_kremlovskyi/playwright-failure-analyzer";

await withCopilotAnalysisClient(
  { smallModel, bigModel },
  optionalToken,
  async (client) => {
    // The application prepares/registers a fresh run here, after preflight.
    const manifest = validateManifest(preparedJson, actualRunDirectory);
    const analysis = await analyzeRun(
      client,
      actualRunDirectory,
      manifest,
      smallModel,
      onAttemptProgress,
    );
    if (manifest.failures.filter(isAnalyzableEntry).length > 1) {
      await groupRun(
        client,
        actualRunDirectory,
        manifest,
        analysis.records,
        smallModel,
        bigModel,
      );
    }
  },
  { signal },
);
```

Prepared-run APIs write only their own evidence/grouping files and refuse
conflicting output. They do not replace/delete prior runs or manage report IDs.
They do not write the shared result/summary envelope; use the high-level runner
above when producing a complete interoperable analysis bundle.
The client wrapper owns runtime shutdown; when supplying another `AnalysisClient`,
the caller must arrange cancellation of active requests and client cleanup.

`copilotAccessCheck` and `copilotModels` support separate access checks and model
pickers. Pure evidence renderers, schema-v4 types, and artifact constants are also
exported. Importing the package does not start the runtime.

## Output

```text
failure-analysis/
  run-<UTC timestamp>-<random suffix>/
    index.json
    analysis-result.json
    summary.md
    grouped-analysis.md
    final-analysis.md       # optional, written later by a review/comparison consumer
    <attempt>/
      failure.json
      error.md
      evidence.json
      ai-analysis.md
      ...raw reader evidence
```

- Run names use one UTC creation timestamp with colons and the decimal point
  replaced by hyphens, followed by an exclusive random suffix. Example:
  `run-2026-11-06T15-04-05-123Z-a1B2c3`. They never include a producer-specific
  report UUID. `createAnalysisRunDirectory(outputDir)` exposes the same allocator
  for callers needing only a fresh directory and its identity.
- Reader manifests keep schema version 2; canonical AI evidence keeps schema
  version 4. The result envelope now has schema version 2, adding `runId`,
  `createdAt`, `source`, and optional `environment`/`region`. `runId` is the exact
  directory basename; `createdAt` is its ISO UTC creation time, not the source
  test date or extraction time.
- `error.md` is ground truth. Each fenced Error details block remains an exact,
  ordered source issue in `evidence.json`.
- Invalid model output gets one correction; a second invalid response retains
  low-confidence source-only issues with a warning and partial run status.
- Grouping uses one bounded evidence round and one reference repair, preserving
  valid issues and explicitly recording provisional/unclassified results.
- Evidence requests allow up to 10 lookups, 10 distinct issues per lookup, and 30
  issue references across all lookups. Repeated issues in different lookups count
  toward the total. These limits are included in the grouping prompt.
- Requested source sections are limited to 6,000 characters each and 48,000
  section characters in total; exhausted budgets can leave later sections
  unavailable. These character limits are not a cap on total model context or
  tokens. Each source file retains its 4 MiB read limit.
- Evidence refinement failures retain the provisional report and record
  `evidenceErrorCode` and `evidenceErrorMessage` in grouping diagnostics. Warning
  summaries use fixed descriptions of the failure category, not raw diagnostic
  messages.
- `summary.md` is deterministic, including zero/single-attempt and failed runs.
  It includes counts/status and bounded evidence-refinement warnings, not test
  names, source blocks, network bodies, or raw diagnostic messages.
- Grouped Markdown exists only when grouping produces a valid artifact.
- `attemptUsage` contains token counts only when the SDK reports them. Grouping
  usage is recorded in its diagnostics; neither is a currency/billing estimate.
- Artifact pointers are relative to the run directory. `runDir` and original
  reader trace paths describe the machine that produced them; do not trust them
  as filesystem authority after downloading an artifact.
- Resolve a supplied grouped report against its actual parent manifest, not its
  historical absolute header path. Require an explicitly supplied matching root
  if the grouped report has been detached. `validateManifest(value, localRoot)`
  validates folders against that local root and does not trust embedded paths.
- Legacy random-only CI and timestamp-plus-report-UUID dashboard directories
  remain valid inputs; do not rename or rewrite them. Consumers should accept
  result schema v1 and missing legacy dashboard result metadata. The exported
  `LegacyAnalysisResult` type and `renderSummary` support v1 results. Missing
  completion metadata means unknown, not complete.
- For legacy runs lacking a reliable timestamp, ask for a verified analysis date;
  never substitute extraction time or infer an ambiguous date from a test title.
- Grouping remains conditional for zero/single-attempt runs. Preparation failure
  can leave only the result and summary, without a valid manifest. Hard process
  termination can interrupt persistence entirely; missing terminal files never
  establish success.
- Keep GitHub artifact wrappers and dashboard ownership parents outside this
  bundle contract. Upload the whole output parent to retain exactly one canonical
  run directory for a single invocation, including partial output.

## GitHub Actions consumption

After publication, add the package to your project's manifest/lockfile and an
npm script:

```json
{
  "scripts": {
    "analyze:failures": "playwright-failure-analyzer analyze"
  }
}
```

The analysis job installs dependencies, downloads the exact report artifact from
the test job, and then runs:

```yaml
- name: Analyze failures
  env:
    COPILOT_GITHUB_TOKEN: ${{ github.token }}
    SMALL_MODEL: ${{ vars.COPILOT_SMALL_MODEL }}
    BIG_MODEL: ${{ vars.COPILOT_BIG_MODEL }}
  run: |
    npm run analyze:failures -- \
      --report playwright-report \
      --output failure-analysis \
      --small-model "$SMALL_MODEL" \
      --big-model "$BIG_MODEL" \
      --timeout-ms 900000
```

This is a step fragment, not a complete workflow. Give the analysis job
`contents: read` and `copilot-requests: write`, an explicit failed-prerequisite
condition, and time for artifact upload after analysis fails. Keep application
secrets and deployment permissions out of the analysis job. Retain the original
test failure. Authentication/model access must be smoke-tested with the installed
SDK in the target organization; the unit suite does not make billable requests.

## Data handling and limitations

**Evidence is not automatically redacted.** Error Markdown, test source,
page content, and selected network data are sent to GitHub Copilot. Obtain
approval for the report content before using real regression reports. Restrict
artifact access/retention. Do not paste raw evidence into public workflow
summaries. The model can only infer causes supported by supplied evidence.

Sessions expose no tools, skip repository instructions/skills/hooks, disable
configuration discovery, and run in an isolated working directory. This limits
agent actions; it does not make sensitive evidence safe to disclose. BYOK/provider
environment overrides are not forwarded to the owned runtime.

Session state stays in an owned temporary configuration directory, which is
removed after the sessions disconnect and the runtime stops. Local login
configuration is kept separate and is not deleted during analysis cleanup.

Screenshots can be extracted for human inspection, but are not automatically
submitted for visual analysis. Global setup/infrastructure errors and failures
without trace evidence are not diagnosed by a report-only model fallback.

## Development and publishing

```sh
npm ci
npm test
npm pack --dry-run
npm pack
```

Tests use generated reports and fake model clients. Real-runtime checks cover
startup and concurrent session creation/disconnection with both explicit-token
and separate local-login storage. They use synthetic credentials and an inert
loopback provider, verify temporary-state cleanup, and make no model inference
requests. No real reports or credentials belong in fixtures.

After signing in with Copilot CLI or GitHub CLI, opt into the stored-login
integration check (no inference calls):

```sh
PWFA_TEST_STORED_LOGIN=1 node --test tests/runtime.test.js
```

In PowerShell, set `$env:PWFA_TEST_STORED_LOGIN = "1"` before running the same
`node --test` command. Unset token environment variables first: this check must
exercise stored credentials, not an explicit token.

Release checks cover Windows (Node 22) and Linux (Node 24), including independent
tarball installation, CommonJS/ESM imports, declarations, the executable, and
owned process-tree shutdown. The declared engine range follows dependency
requirements; every Node version and processor architecture has not been tested.
Live small/big-model inference through the packaged SDK still requires a separate
target-environment smoke test before production use.

The SDK is pinned to 1.0.29, bundling runtime 1.0.107 for current stored-login
compatibility and Zod 4.6.7. No global CLI path or platform-specific runtime
override is required. The lockfile records the tested resolution. Recheck audit,
stored-login authentication, and session isolation when upgrading; do not use a
library-local override as a supposed fix for downstream consumers.

Only `dist/`, this README, the MIT license, and npm's package manifest are
published. The planning document, tests, local caches, and tarballs are excluded.

Publication is manual:

```sh
npm publish --access public
```

Publishing permissions/credentials are separate from Copilot authentication.
This command is documentation for the package owner, not an automated release
step. Consumer migration should begin only after publication is confirmed.

## License

MIT. The extracted engine retains the copyright notice of the Playwright Report
Viewer Authors; see [LICENSE](LICENSE).
