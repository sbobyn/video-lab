# Video Lab experience review

Review started 2026-12-15 by the existing Video Lab lead. Source: `main` at
`db79fbf269453550080d91b3b7c1cf4d9dc9632b`; implementation branch
`fix/ste-3088-cohesive-workspace`. Changes and runtime evidence below are scoped to
that candidate and its reviewed patch. This is not release or human acceptance.

## Product direction

Video Lab is a creator's scene-to-film workspace. Its distinct value is keeping
blocking, cast, camera intent, generated variations and the chosen cut together.
The viewport is a tool for making a shot, not the product's entire navigation model.
Comfy is an execution backend; users should not have to reconstruct their creative
project from job IDs or know which backend owns a particular screen.

Keep **Build → Shoot → Cut** as stable destinations, not compulsory wizard steps.
Keep project identity, current shot, save state and job activity visible while
moving between them. **Library**, **Jobs**, **Setup** and **Help** are supporting
utilities. A provider connection, preparing a workflow, and approving a charge must
remain three different actions.

## Feature purpose and disposition

| Capability | User purpose / home | Direction |
|---|---|---|
| Projects and starters | Start quickly; return to owned work | Explicitly duplicate examples, show saved/unsaved and media coverage. |
| Scene/object/group editing | Stage action and composition in Build | One selection/inspector model; keep undo and keyboard transforms. |
| Cast cards, looks, style sheets | Preserve identity and visual direction | Describe the relationship between a shared asset, its project copy and a shot reference. |
| Shared asset library and imports | Reuse assets with provenance | Keep separate from a project's media browser; show version, rights and missing dependencies. |
| Shot list and camera controls | Turn a scene into coverage in Shoot | One current-shot identity across filmstrip, viewport and inspector. |
| Fly camera, phone and gamepad | Record intentional camera motion | Advanced input modes with clear entry/exit, device requirements and capture state. |
| Keyframes and paths | Author repeatable motion | Reuse transport/time semantics; avoid a second competing timeline. |
| Blockout capture and stills | Generate concrete camera reference | Distinguish existing media from recapture after scene edits. |
| Image/video generation | Produce variations from approved inputs | Prepare → inspect plan → approve → run → collect → review; no run on connect. |
| Models and references | Control what a workflow consumes | Progressive disclosure of technical mapping, with clear eligibility and missing-input explanations. |
| Masked edits | Make a bounded derived variation | Preserve parent, masks, deliberate review and unchanged winner/cut. Keep experimental limits visible. |
| Take lab / winner selection | Compare results and deliberately choose | Original, candidate and chosen take are distinct. Never select merely because a run finished. |
| Cut, trim and film export | Assemble a useful finished result | Shared chosen-take resolver; hard cuts and silent export remain explicit limits. |
| Jobs, progress and spending | Know what happened and what it may cost | One durable run identity; UNKNOWN is a recovery state, not an invitation to rerun. |
| Batch / variants | Explore several controlled alternatives | Same run/approval/review contract as a single shot; visible total reservation and target. |
| ZIP export/import | Hand editable work to another person | Explain what travels, what must be remapped, and what is not reproducible yet. |
| Setup and theme | Make optional services usable | Diagnostics today; future durable settings must distinguish secrets, overrides and ordinary preferences. |
| MCP / agent control | Operate the same project programmatically | Same commands, validation and cost authority as UI; keep provider credentials outside projects. |
| Blender handoff | Bring externally authored assets into previs | Explicit one-way artifact boundary; no implied live synchronization. |
| Guides/reporting/static demo | Discover capability, recover and give feedback | Link guidance at the action; preserve read-only demo limits and redact reports. |

## Design foundation

Reuse the existing semantic colors, spacing, typography, motion and focus tokens in
`src/director.css`, shared `.btn`/`.field`/`.seg` styles, and mobile target sizes in
`src/director-mobile.css`. No framework, font install or new brand is necessary.
Density is appropriate for an editor; priority goes to readable hierarchy, consistent
action placement, truthful state, keyboard reachability and stable resizing.

Source review found duplication in dialog/sheet construction and responsive DOM
ownership rather than an absence of a design system. Consolidate behavior before
consolidating every visual component. Introduce a shared primitive only after two
actual consumers agree on focus return, close/cancel, loading, error and layout rules.

## Confirmed source findings

| Priority | Trigger and source | Consequence / bounded action |
|---|---|---|
| P1 | `initMobile` in `src/director-mobile.ts`: automatic reload at layout-tier changes | Can interrupt draft/capture state. Replace with reversible layout ownership on the same nodes. |
| P1 | `previs.shotsH` restore in `src/director.ts`; `.rail-shots` in `src/director.css` | Tall saved strip can hide Scene in a shorter window. Clamp effective size without destroying preference. |
| P2 | Panel JS limits versus vw grid caps in those same files | A separator can announce/save a size the panel cannot reach. Share effective geometry and report actual bounds. |
| P2 | Resize handlers end only on pointerup | Cancellation can leave drag state/listeners. Idempotent terminal cleanup and persist at completion. |
| P2 | Shot-list RAF tasks in `renderShots` | Detached old thumbnails can still consume work. Skip obsolete/disconnected tasks; do not claim all thumbnails rerender. |
| P2 | Unguarded optional localStorage/JSON preferences | Corrupt or denied preferences can block otherwise usable projects. Add validated preference access in a separate bounded change. |
| P2 | Mobile tabs/radios and hidden skip links | Responsive keyboard interaction differs from declared semantics. Share selection/focus behavior and preserve useful destinations. |
| P3 | Home `heroCycle` after its deadline while paused/hidden | Repeated 120ms wakeups. Cancel scheduling until visible/unpaused; this is not a measured high-CPU claim. |

The existing viewport container query already puts tools on another row below760px;
that is not a proven defect. Three's internal context restoration and the thumbnail
cache also rule out blanket claims of broken restoration or constant GPU rerendering.

## Runtime acceptance matrix

Test the actual app with disposable synthetic/starter projects, paid execution off,
no provider keys, and confirmed hardware rendering. December15's explicit permission
allows the lead's built-in Mac browser for this review only; the standing remote-only
policy continues for other work/workers. Do not reuse the live user instance/data.

- Phone:320×568,375×667,390×844; phone landscape844×390.
- Tablet:768×1024 and1024×768; touch behavior must be distinguished from CSS size.
- Desktop:880×600,1024×768,1280×800,1366×768,1440×900,1920×1080.
- Transitions: continuous width/height changes, cross880/1024 both ways, collapsed
  panels, saved oversized dimensions, open forms/dialogs, long project/shot labels.
- Keyboard: reach each destination, select tabs/radios with arrows, visible focus,
  escape/close/return focus, scrolling with browser zoom and reduced motion.
- Workflow: open example copy, select object/shot, edit/reopen, inspect camera,
  capture only when required, review existing takes, trim/export and import a copy.
- Performance: idle/hidden behavior, stale thumbnails, repeated navigation,
  bounded panel drag work; profile actual frames before promising frame-rate gains.
- Audio: current film export is silent. No audio engine or sound editing is
  implemented; missing audio is a product capability limit, not a playback bug.

No finite matrix establishes absence of every layout, transition or performance bug.
Record actual checked states and failures; keep untested cases open.

### Results — 2026-12-15

The eight source findings above are addressed in this candidate. Additional runtime
repairs keep the first-run card bounded/scrollable, offer **Add object** on an empty
Build stage, align home guidance with Build/Shoot/Cut, and show the actual trimmed
Cut duration on mobile using the sequence's existing summary. Introductory copy now
distinguishes provider-off blockouts from optional generated variations.

| Check | Observed result | Limit |
|---|---|---|
| Actual renderer | Apple M4 Max, ANGLE Metal, WebGL2 | One Mac/browser, not physical mobile qualification. |
| Open report draft across 12 sizes | Same dialog/input and unsent text; no page reload, document horizontal overflow or captured JS error | 320×568 through1920×1080, including879/880 and landscape; one representative dialog. |
| Workspace transitions | Build/Shoot/Cut, mobile arrow-key navigation, selected object sheet → desktop inspector, draft/node identity preserved | Capture-in-progress resizing, all task dialogs and real touch gestures not qualified. |
| Empty stage | Add object opens the object menu; first-run guide scrolls within the viewport | Other coach marks still need a complete keyboard/screen-reader/zoom pass. |
| Starter edit/reopen/export | Duplicated Mountain Trail, trimmed to3.50s, exported84-frame H.264720p, reopened persisted trim/export | Existing bundled generated media; no generation claim. |
| New scene capture/export | Added person, captured72 frames/3s at720p; local capture reported2.6s; exported72-frame H.264 | One short shot; no complex animation/device/provider qualification. |
| Focused checks | Typecheck;35 tests across desktop/mobile, layout, session identity, clock and preferences; client production build | Existing locked dependencies; no install, server rebuild, demo build or full suite. |
| Four-second frame sampling | Simple scene p95 gap9.3ms, no long tasks;83-object starter load p95 gap9.2ms with one318ms long task; warmed starter p95 gap9.2ms, no long tasks | Browser RAF intervals, not GPU render timings or a sustained benchmark; loading work not attributed. |

FFprobe independently confirmed both exports' dimensions, frame counts/durations
and video-only streams. The live user server and existing data were untouched.
Private screenshots and machine-readable evidence stay outside the public repository.
Late preference fallback refinements are covered by fixtures; the runtime observations
above precede those refinements and do not simulate a real storage denial.

**Open performance finding:** attribute the starter-loading318ms task before changing
asset decode, shader warm-up or thumbnail scheduling further. Record a trace with
startup marks and a representative large project; compare cold/warm runs on qualified
hardware. The warmed sample does not prove the absence of interactive or memory issues.

**Remaining interaction debt:** Make blockout currently opens the broader Generate
video dialog, where capture remains usable without a provider. Preserve that working
path, but separate its capture-only entry intent from the paid-generation primary
action in a later scoped design change. Library/cast/shared-image relationships,
advanced camera modes, batch operations and every modal need deliberate state-by-state
review; the feature-purpose inventory is source review, not blanket visual acceptance.

### Source map and design ownership

- Workspace/selection: [`director.ts`](../../src/director.ts); adaptive shell:
  [`director-mobile.ts`](../../src/director-mobile.ts),
  [`director-mobile-core.ts`](../../src/director-mobile-core.ts).
- Versioned tokens and controls: [`director.css`](../../src/director.css),
  [`director-mobile.css`](../../src/director-mobile.css); shared dialog helpers:
  [`director-common.ts`](../../src/director-common.ts),
  [`director-mobile-sheet.ts`](../../src/director-mobile-sheet.ts).
- Scene/camera lifecycle: [`director-scene.ts`](../../src/director-scene.ts);
  take review: [`director-takes.ts`](../../src/director-takes.ts);
  Cut/preview/export: [`director-sequence.ts`](../../src/director-sequence.ts).
- Cast/library: [`director-looks.ts`](../../src/director-looks.ts),
  [`director.ts`](../../src/director.ts) (`openAssets`); generation preparation:
  [`director-videogen.ts`](../../src/director-videogen.ts).

Paper inventory exposed no Video Lab design home. No unrelated open file was changed,
and no Paper approval or synchronization is claimed. This patch maintains the existing
source design; a new visual direction should get a project-owned Paper exploration
before replacing production tokens/components.

## Larger design work after this repair

1. A single adaptive workspace shell owns slots for project/shot navigation,
   viewport, inspector and transport. Device tiers change placement, not project
   ownership or app lifetime. Avoid parallel desktop/mobile business logic.
2. One run-plan panel presents target, input mapping, model/node compatibility,
   costs/privacy and reproducibility before approval. Local and Cloud share that
   panel but retain their own capability/error semantics.
3. A project portability panel previews included assets, recipe/run manifests,
   missing models/nodes, rights and credential-free connection remapping.
4. Shared dialog/task primitives standardize keyboard/focus, cancellation,
   responsive bounds, busy/unknown/retry states and overflow for existing consumers.

These are proposals, not permission to migrate formats, add accounts or replace the
current scene editor. See [execution and sharing architecture](../workflow-architecture.md).
