# Video Lab experience review

Review started 2026-12-15 by the existing Video Lab lead. Source: `main` at
`db79fbf269453550080d91b3b7c1cf4d9dc9632b`; implementation branch
`fix/ste-3088-cohesive-workspace`. Changes and runtime evidence below are scoped to
that candidate unless marked [workspace follow-up](#workspace-follow-up).
Release and human acceptance remain pending.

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

### Workspace follow-up

2026-12-15 · base `91f1446e23f819724198d7409556a7cb8d6a6cc4` ·
`fix/ste-3088-workflow-and-loading`. This builds on the first review. The
measurements below use the built-in browser, a separate loopback server,
disposable data and no provider keys. WebGL reported ANGLE Metal on Apple M4 Max.

**What changed for a creator**

- Projects prioritizes saved previews. Offscreen cards wait, and opening Setup
  pauses the showcase. Cast images filters by name or handle and builds the
  shared-image choices on demand. Closing Library and Take lab releases their media.
- The [Story editor](../../src/director-story.ts) keeps unsent titles and
  descriptions through panel rebuilds and resizing. A saved change arriving during
  editing offers a comparison and an explicit choice. A failed save can be retried.
  Drafts live in this tab. The browser may suppress a leave warning.
- [Camera blockout](../../src/director-blockout.ts) separates free local recording
  from generation. [Capture](../../src/director-capture.ts) checks shot and scene
  inputs across model loading, frame recording and encoding. Stopping before
  encoding keeps the previous clip. An engine asset completed before an input
  mismatch can remain unattached. These client checks cannot serialize remote writes.
- Cut follows saved order, versions and trims, including repeated shots. A partial
  preview cannot be exported. The per-shot board protects repeated clips until
  a per-occurrence editor exists. Quotes bind to the reviewed shot and inputs.
  Unknown submissions and accepted jobs awaiting collection require different
  recovery actions. Neither implies a free retry or a chosen take.
- Compare and Overlay share playback controls above the media. Opening Take lab
  mid-wipe reveals all bands on return. Manually positioned dividers stay put
  unless the viewer needs more space to keep the handles reachable. **Clip details**
  gives timing and resolution near the viewer on both desktop and phone.
- [Region editing](../../src/director-masked-edit.ts) keeps mask preview and
  saved radius consistent. A one-tap, 28-pixel-wide mark reopened at the same
  coordinates. Undo, redo, frame seeking and reopening a draft were exercised.
  No paid submission or generated edit was attempted.

**Checks and scale**

| Measurement | Before | Follow-up |
|---|---:|---:|
| Mountain Trail, longest startup task in each of three runs | 180, 176, 168 ms | 108, 107, 117 ms |
| Idle editor and transport callbacks in a 1.102 s sample | 264 | 0 |
| Cast images, median synchronous open through layout, three runs | 109 ms | 24 ms |
| Cast images, option elements at open | 8,082 | 214 |
| Home, active videos under Setup | 10 | 0 |
| Main editor JS chunk, uncompressed Vite decimal kB | 489.05 | 465.97 |

The startup comparison preceded the last Cut controls changes. It interleaved
production builds at 1280 × 800 on the
same 83-object, four-shot project. The base was served beside the patch from the
same local server. The median longest main-thread task fell from 176 to 108 ms.
First scene and thumbnail work can still exceed 50 ms on separate frames.
The median sum of reported long-task durations was 176 ms on **both** builds.
The result supports a shorter single stall, not less total startup CPU time.
Earlier busy samples were much slower. Browser scheduling and cache state varied.

In three home checks with visible saved media, the earlier build reported
longest tasks of 4,562, 4,719 and 530 ms. No tasks over 50 ms were observed in
three follow-up samples of about one second. Home content and media availability
matter. Earlier idle, Cast and home samples were taken during implementation,
before final copy, camera and layout refinements. Neither idle build drew a scene
frame. The improvement there was removal of two callbacks on every display tick.

The built-in browser ran a production client against scratch storage. Direct
desktop checks used 1280 × 800. Same-origin viewport frames exercised widths from
320 to 1920, including 568 × 320 landscape. A frame-by-frame check of selected
object controls found no collisions in 24 size changes and 14 more with the shot
monitor folded. A 1280 → 880 resize previously squeezed the stage to 210 px and
clipped 100 px of tools. It held at 377 px on the repeat. The landscape menu
returned to Projects and Back reopened the saved cut. Keyboard checks covered
grouping, a focused monitor, dialog focus and retaining a Story selection on resize.
A synthetic unload event tested draft warnings, not a native confirmation dialog.

Local capture at 640 × 360 and 1280 × 720 produced three-second clips. A capture
survived resizing across desktop, tablet and phone. After the source checks were
tightened, **Review in Cut** showed blockout v5. Export v4 played to completion
with zero reported drops. FFprobe found a single H.264 stream, 1280 × 720,
72 frames at 24 fps. A separate repeated-shot edit played its three trims and
exported 60 frames. Samples from the output matched the intended source clips.
On the final Cut build, the repeated edit played from 0.50 s, 1.00 s and 3.00 s
to the last trim at 3.75 s. A 5.00 s blockout and 4.71 s result stopped together
at 4.71 s in Compare. Keyboard replay, seek, divider travel and eight viewport
states included a 310 px wide player in phone landscape.

**Open evidence.** Test physical touch, software keyboards, device controls,
screen readers, browser zoom, actual context loss, long sessions, memory and
cold starts elsewhere. No fresh install, public demo rebuild, full suite, real
provider, paid workflow or release qualification was part of this follow-up.
Next performance question: how much first-draw time belongs to shader compilation,
scene construction and GPU readback? Profile before changing render quality.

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
