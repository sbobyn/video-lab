# Execution, reproducibility and sharing

Proposal dated2026-12-15; source baseline `db79fbf269453550080d91b3b7c1cf4d9dc9632b`,
branch `fix/ste-3088-cohesive-workspace`. This document proposes boundaries and
contracts. It does not implement new providers, OAuth, accounts, storage, migrations
or workflow execution. Existing recovery and original-media holds remain.

## Observed code and useful foundations

- `src/director.ts` owns scene/selection/workflow UI and coordinates many panels.
  `src/director-mobile.ts` rearranges those nodes and adds alternate input/navigation.
  View state, project state and async operations are too closely coupled for easy
  responsive changes, but they should not be replaced all at once.
- `server/previs/director.mjs` owns editable scene documents, a serialized write
  queue, imports/exports and shared-library commands. `store.mjs` owns a distinct
  engine/workbench project. A director project is not the engine's entire identity.
- `generation.mjs`, `generation-routes.mjs` and `backends.mjs` already separate
  request identity, workflow binding, graph/schema validation, quoting, dispatch,
  collection and attachment. `budget.mjs` is the spending authority. Preserve these
  safety boundaries; a new frontend must not dispatch directly around them.
- Backend snapshots distinguish local ComfyUI and official Cloud; credentials are
  server environment references. The current adapter uses native ComfyUI endpoints
  and the legacy Cloud API; merely changing a URL does not create a portable contract.
- `shared/regen.mjs` records input/parameter/seed-setting manifests and reports
  changed dependencies. It is valuable invalidation evidence, not a guarantee of
  identical pixels across devices/model versions.
- Director ZIP export hashes files and includes project/assets/refs/refgen records.
  Import creates a new identity, verifies hashes, marks assets imported and clears
  engine render handoff bindings. This is editable sharing, not complete runnable
  environment reproduction. Do not silently preserve stale engine pointers.
- The scene, engine, library, generation/refgen, masked receipts, batch and budget
  stores each have ownership. A scene ZIP is narrower than full-install recovery.

## Proposed responsibility graph

Observed entrypoints/contracts:
[`director.ts`](../src/director.ts), [`openDirector`/`directorRoutes`](../server/previs/director.mjs),
[`openGeneration`](../server/previs/generation.mjs),
[`backendSnapshot`/`createBackend`](../server/previs/backends.mjs),
[`budget.mjs`](../server/previs/budget.mjs),
[`videoKey`/`manifestChanges`/`videoVerdict`](../shared/regen.mjs) and
[`winnerOf`/`cutAsset`](../shared/takes.mjs). Check these existing seams before
introducing another run, asset or selection authority.

Dashed flows are proposed; current source counterparts are named above. This is an
editable design, not a diagram asserting shipped infrastructure.

```mermaid
flowchart LR
  UI[Adaptive workspace: Build / Shoot / Cut] -. commands .-> App[Application services]
  Agent[MCP / agent] -. same commands .-> App
  App -. scene writes .-> Projects[Project repository: single writer / revisions]
  App -. prepare only .-> Plan[Immutable run plan]
  Plan -. inspect .-> Caps[Target capability snapshot]
  Plan -. hashes and roles .-> Assets[Project asset catalogue]
  Plan -. explicit approval .-> Runs[Durable run coordinator]
  Runs -. reservation .-> Budget[Budget authority]
  Runs -. choose adapter .-> Local[Local ComfyUI adapter]
  Runs -. choose adapter .-> Cloud[Comfy Cloud adapter]
  Runs -. later capability .-> V2[Versioned API v2 adapter]
  Local -. receipt / output .-> Runs
  Cloud -. receipt / output .-> Runs
  V2 -. receipt / output .-> Runs
  Runs -. quarantine then collect .-> Assets
  Assets -. deliberate review .-> Takes[Take / winner selection]
  Takes -. explicit edit .-> Projects
  Projects -. export manifest .-> Bundle[Portable project package]
  Plan -. redacted recipe .-> Bundle
  Assets -. included bytes or declared dependencies .-> Bundle
  Bundle -. validate / remap / fork .-> Import[Recipient import preview]
  Import -. new project .-> Projects
```

## The contracts to introduce incrementally

| Record / interface | Minimum information | Ownership rule |
|---|---|---|
| Project | Stable project/shot/entity IDs, schema version, revision, selection-independent scene/cut | A serialized command/repository boundary; UI preferences do not mutate it. |
| Asset record | Content digest, type/size, source/rights, role and derivation parents | Immutable content; labels/selection can change without rewriting bytes. |
| Workflow recipe | API-format graph digest plus editable workflow when supplied, input/output role mapping and parameter schema | Explicit version; no secrets or machine file paths. |
| Environment lock | Comfy/runtime/API version, custom-node versions, model names plus verified digests when known, extensions and device requirements | Unknown facts stay unknown; no automatic model download or rights claim. |
| Target profile | Stable user label, adapter/API version, endpoint reference, auth reference, capability cache timestamp, cost/privacy class | Private installation settings; portable projects contain only logical target requirements. |
| Run plan | Frozen project revision, recipe, resolved seed, input digests, parameter values, target/capabilities, estimate and approval fingerprint | Changing any approved input invalidates approval and creates a new plan. |
| Run receipt | Local request ID, provider identity, attempt state, accepted job/output IDs, timestamps, actual/unknown cost, collected hashes | Persist before side effects; accepted retrieval never becomes a new dispatch. |
| Review decision | Candidate identity/digest, parent, review scope, explicit chosen-take event | Completion does not set winner or edit the cut. |
| Portable package | Schema/app version, assets and digests, recipes/environment locks, redacted provenance, missing/dependency/rights report | Verify before write; import as a fork and remap target credentials locally. |

### Local, Cloud and mixed execution

A mixed project should route **whole stages**, for example local blockout → local
image preparation → Cloud video → local encode. Keep materialized input/output assets
and receipts at each handoff. Do not promise transparent distribution of arbitrary
nodes inside one graph: model/node support, data transfer, credentials, costs and
execution semantics need explicit stage contracts.

Target selection belongs on a run plan, with a project default and per-run override.
Show supported inputs/models, destination, transferred bytes, estimate/unknown charges,
queue/capacity and why an option is unavailable. Never silently fall back from local
to billed Cloud, or change target while reconciling an accepted/unknown run. A failed
result download is a collection retry against the original run; an unknown submission
requires reconciliation before another approval/run.

Keep connection testing read-only. No generation on connect, import, reopen, navigation,
capability refresh or default change. Do not assume remote/local nodes are free merely
because the host is local; partner/API nodes can incur separate charges.

### Reproducibility has levels

1. **Replay media:** included chosen outputs play without any provider. This is the
   most useful first sharing guarantee and should stay independent of paid accounts.
2. **Reopen editing:** scene/cameras/cast/cut and included assets remain editable;
   show missing dependencies and which earlier clips no longer match current blocking.
3. **Reconstruct inputs:** graph, resolved seeds, source hashes and environment lock
   can be validated on a recipient's installation without generating.
4. **Re-execute:** user maps an approved compatible target, reviews transfers/cost
   and deliberately runs. Exact pixel reproducibility is a separate measured property;
   a seed alone does not establish it.

An import preview should say which level is available and why, never simply “ready”.
Use explicit include/exclude options for large media, original sources, reusable assets
and private prompt/identity material. Report missing bytes and rights; do not auto-upload
or fetch third-party assets. Preserve old package schemas with migrations tested on copies.

## Current upstream facts and qualification boundary

Checked2026-12-15 against Comfy's primary documentation:

- The [v2 design notes](https://docs.comfy.org/development/api-development/sdks-design)
  describe a versioned job API, authoritative polling, optional live events and a local
  proxy; they also list capability gaps. This supports evaluating an adapter, not
  rewriting a working integration on assumption of complete parity.
- The [legacy Cloud overview](https://docs.comfy.org/development/cloud/overview)
  calls v1 deprecated but still available, and separates Cloud-only account/model/node
  functions from portable execution. Preserve the existing adapter while qualifying a
  versioned successor.
- [Comfy MCP](https://docs.comfy.org/agent-tools/mcp) documents Cloud MCP OAuth and a
  local connection. That does not establish the OAuth/billing contract for a separate
  Video Lab web application's user-owned connection. Steven still needs to establish
  integration access with Comfy under STE-3145.

No account/API compatibility, subscription entitlement, idempotency, cancellation,
refund or billing behavior was tested here. Current upstream documents are evidence
of the published proposal/surface, not this installation's qualified service contract.

## Recommended delivery order and existing plan

| Stage | Outcome / acceptance | Existing work and dependencies |
|---|---|---|
| 1. Stable creative shell | Resize without reload/draft loss; consistent navigation, focus, dialogs and effective panel limits | STE-3088; this repair branch. Actual viewport/keyboard matrix before acceptance. |
| 2. Explicit execution plan | One UI for inputs/target/compatibility/privacy/cost, immutable approval; fake local/Cloud adapter tests prove no run on connect or retry | Extend existing generation services; STE-3092's recovery guarantees remain invariants. Scope a child after live tracker deduplication. |
| 3. Portable project level1–3 | Credential-free package, replay/export useful offline, import preview, missing-dependency and target remapping checks | STE-3088 recovery; STE-3089/3091 provenance/producer contract. No model rebake or new download. |
| 4. Qualify API v2 | Parallel adapter contract fixtures, authoritative job readback and version/capability failures; one separately approved real pilot | STE-3145 access/billing decision; preserve legacy adapter and old receipts. |
| 5. Hosted access | Isolated example copies, persistence/quota/eviction/backup/privacy and costs made explicit | STE-3135 decision → STE-3139 hosted workflow → STE-3144 website/download. Local review independent. |

Live Linear access was unavailable during this review (the available tracker adapter
had no Linear credentials). These are links to existing records, not verified current
states or new tickets. Reconcile current descriptions/children before adding work.
No large format/storage/account rewrite is authorized by this proposal.

## Architecture maintenance

Keep `docs/status.md` as the observed source map; update it when an implementation
changes an entrypoint or persistence/interface boundary. Keep this proposal explicitly
separate until adopted. Preserve dated decisions and measure actual users' workflow
friction before extracting a cross-project framework or replacing the render engine.
