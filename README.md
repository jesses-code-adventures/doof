# doof

A first-person listening world in **Blood 0.0.30** and **[blood-web](https://github.com/anomalyco/blood-web)**. An empty, lantern-lit Australian bush doof: eucalypts, banksias, she-oaks, paperbarks and Moreton Bay figs with aerial roots, scattered shrubs, slowly drifting clouds, handmade timber stages and canvas sails, fairy lights, cool mist, and a place for each song.

About one in five trees is a bare, branching snag, scattered deterministically across the species. These suggest dead or stressed trees, not seasonal leaf drop: most of the living trees here are evergreen. Figs retain their aerial roots even when bare.

## Run

Requires Blood 0.0.30, Clang, `wasm-ld` (Homebrew: `brew install lld`), and Python 3.

```sh
blood pkg fetch
bash scripts/build.sh
python3 scripts/serve.py
```

Open **http://localhost:4173**. Click **Enter** to enable audio. Serve `dist/` on any static host for deployment; use HTTPS outside localhost. No Node/npm app, bundler, server database, or AWS account required.

On macOS, if `wasm-ld` is not on your PATH:

```sh
export BLOOD_WASM_LD="$(brew --prefix lld)/bin/wasm-ld"
```

- **Desktop:** WASD / arrows to walk; mouse to look; Q/E to turn; **Space to jump**; Escape or Pause for settings. Click the world to recapture the mouse. Drag to look when pointer lock is unavailable. Walk up to a food truck and press **E** to buy; click to eat or drink.
- **Stage video:** within 30 m of a video stage, tap **Fullscreen video** or press **F**; use the player's **Done/back** control, **F** or **Escape** to return.
- **Touch:** left thumb pad to walk, drag the world with the other thumb to look/turn, and tap **Jump**. Nearby **Buy**, **Eat/Drink**, and **Sit down & play** buttons replace keyboard shortcuts. Tap board pieces/squares/pits to play; close the game (**×**) to stand up. The top-right pause button opens settings, controls, and the stage directory.
- Volume and mute are always visible and also available while paused. Volume is remembered locally.
- Pause stops playback without resetting tracks. Switching tabs or windows keeps audio playing; movement controls clear and hidden-tab rendering sleeps.
- The pause menu has a clearing directory for directly visiting a stage, and a lower-resolution setting. Nearby detail keeps that quality under load; only the distant view scales down automatically. The HUD stays sharp and crowd motion stays on.
- Reduced-motion preferences freeze tree sway and drifting motes and slow cloud drift; lighting stays **Reactive by default** regardless of the motion setting.
- The pause menu's **Lighting** setting switches between **Reactive** (default) and **Gentle**. Gentle slows the response and keeps beams stationary for anyone who prefers it.

## Your tracks → your stages

Edit **`public/album.json`**, then rebuild:

```json
{
  "title": "Somewhere, after dark",
  "artist": "Your artist name",
  "songs": [
    { "title": "Always there", "file": "audio/always there.mp3", "video": "audio/always there.mp4", "style": "portal" },
    { "title": "Another clearing", "file": "music/another.mp3", "style": "totems" },
    { "title": "A remote track", "file": "https://your-bucket.s3.amazonaws.com/track.mp3" }
  ]
}
```

Each entry creates a stage, not a playlist item. There is no fixed song-count limit. Clearings branch out irregularly, with varied stage orientations, canopy sizes, and bent lantern trails. Connected stages are 72 metres apart; no other stage is closer. Adding entries preserves existing stage positions. An empty songs array gives an empty bush; an entry without `file` or `video` creates a silent stage.

The optional `video` uses the same source rules as `file` and **replaces it as the stage's audio source**. The same video element supplies the picture and soundtrack through the spatial mixer, so playback, pauses, and loops stay synchronized without a second audio player. Videos keep playing while you explore; approaching selects which one is displayed on its stage. Supply a video with an audio track—silent videos remain silent. Use an H.264 / 8-bit `yuv420p` MP4 with AAC-LC audio and its metadata at the start (`faststart`). Seeing's current 1080p export already meets those requirements.

Keep a `file` URL even on video stages: if a browser cannot decode the video, the same player falls back to that audio file, preserving its playback position and spatial mix. The failed screen and fullscreen button are disabled for the page session. Network errors remain retryable with Pause → Resume; error messages distinguish download failures from decoding/format failures. Missing OS/browser codecs cannot be fixed by changing HTTP headers.

For a lighter, older-device-friendly Seeing export (720p30, H.264 Baseline Level 3.1), keep the original and its AAC soundtrack:

```sh
ffmpeg -n -i "audio/seeing video.mp4" \
  -map 0:v:0 -map 0:a:0 -vf "scale=1280:720,fps=30" \
  -c:v libx264 -profile:v baseline -level:v 3.1 -pix_fmt yuv420p \
  -preset medium -crf 23 -maxrate 1800k -bufsize 3600k -g 60 \
  -c:a copy -movflags +faststart "audio/seeing video.compat.mp4"
```

Then set Seeing's `video_local` to that new path and run `make media` before deploying; this publishes a new immutable URL rather than replacing cached media. This reduces bandwidth and decoder load, but does not add H.264 support to a browser that lacks it.

### Stage styles

Set a song's optional `"style"` to select its stage design:

| Style | Design |
| --- | --- |
| `canopy` (default) | Timber poles and an elevated fabric sail roof |
| `portal` | Open sky, a large timber frame, and an illuminated inner outline; videos fill its stage-wide opening |
| `totems` | Open sky and six staggered timber columns with glowing caps |

Seeing uses `portal` and Pollen uses `totems` as examples; other songs keep `canopy`. Styles change structure, not stage positions, walking boundaries, audio, video playback, or reactive lighting. Names are case-sensitive; unknown styles fail validation in both the build and the app.

All styles use the same stage-wide video screen (11.23 × 6.23 local units) at the back of the stage. On `portal`, it fills the illuminated frame opening. The canopy clears the screen and the totems stand behind it. The picture is fitted without stretching or cropping; differing aspect ratios leave black bars.

To create a song-specific design, register a name/ID in `style_id()` in `app/world.blood`, add its geometry branch in `stageShape()` in `app/art.blood`, and select that name in the song config. `paint()` packs styles in visible-stage order, so a design follows its song as you move. Keep geometry inside the existing stage footprint and 13.5-unit rendering bound; larger layouts also need collision, clearing, and culling changes. This selects code-defined designs, not arbitrary models or shaders embedded in JSON.

**Sources are ordinary URLs**, not an S3-specific API:

- `audio/name.mp3`: reads your supplied root `audio/` directory and copies that configured file into the build.
- Other relative paths, such as `music/name.mp3`: files inside `public/`.
- `https://…`: streamed directly by the browser, including S3/CDN and signed URLs. HTTPS sources are not downloaded by the build.
- Cross-origin sources need CORS allowing the site's origin (`GET` / `HEAD`, and byte ranges for seeking). Signed URLs must remain valid for the listening session. The static config is public: never put AWS credentials in it.

Use `file_local` / `video_local` alongside the uploaded `file` / `video` URLs:

```json
{
  "title": "Seeing",
  "file": "https://doof.soundsystems.dev/media/<hash>/audio/seeing.mp3",
  "file_local": "audio/seeing.mp3",
  "video": "https://doof.soundsystems.dev/media/<hash>/audio/seeing%20video.av.web.mp4",
  "video_local": "audio/seeing video.av.web.mp4"
}
```

`make build` (or `bash scripts/build.sh`) prefers existing local copies, so you can preview without S3 requests. If a local copy is absent, it falls back to the uploaded URL. `make release` and `make deploy` always use uploaded URLs, even when local copies exist. Local fields are build-only and are removed from the generated config; the tracked `public/album.json` is not changed by building.

The supplied media are configured already. Source audio/video and generated builds are ignored by Git; keep your media backed up separately. Only use music you have permission to publish.

## Deploy to AWS

Production: **https://doof.soundsystems.dev**. Dedicated private S3 bucket behind CloudFront; no app server. Infrastructure and non-secret outputs live in `infra/`. GitHub Actions tests, builds and deploys pushes to `main` (or a manual workflow run on `main`). GitHub uses a repository/branch-scoped AWS OIDC role, not stored AWS keys; it can publish site files but cannot replace media, delete objects or change infrastructure.

One-time setup (also safe to rerun when infrastructure changes). Requires the AWS CLI and an authenticated GitHub CLI (`gh auth login`):

```sh
AWS_PROFILE=sound-systems make bootstrap
```

This creates the `doof-certificate` stack in `us-east-1` and the `doof` stack in `ap-southeast-2`: bucket, CloudFront/OAC, HTTPS certificate, DNS and deploy role. It uses the account's existing GitHub OIDC provider and reads this repository's exact OIDC subject prefix from GitHub, including immutable owner/repository IDs when enabled. Trust is limited to `main`; custom subject templates are rejected. Commit the generated `infra/config.json`; it contains no credentials. The bucket is retained if the stack is deleted.

To publish or replace songs/videos:

1. Keep originals in the ignored `audio/` directory (or under `public/` for other relative media paths).
2. Set `file_local` / `video_local` in `public/album.json`, or replace the file at its existing local path. New entries may leave `file` / `video` empty until upload.
3. Run:

```sh
python3 scripts/deploy.py media --dry-run  # preview URL changes; no AWS calls
make media                              # defaults to AWS_PROFILE=sound-systems
```

`make media` uploads from `file_local` / `video_local` to `media/<sha256>/<original-path>` and updates only the corresponding `file` / `video` URLs after every upload succeeds. Commit the URLs and local paths, not the files. Unchanged files keep their URLs; each changed file gets a new one. Older entries with relative `file` / `video` values are migrated automatically. A fresh clone without local media can build for production without downloading songs. Other HTTPS media URLs are preserved.

To deploy locally, run `make deploy`; otherwise push the changes to `main`. `make test` runs Blood, platform, GPU and Python checks. The workflow pins Blood 0.0.30, verifies its archive checksum, and builds on Linux.

Media and WASM/JS/CSS use independently content-hashed URLs with `Cache-Control: public, max-age=31536000, immutable`. HTML revalidates on each visit. Assets upload before HTML; old hashes are never deleted, preserving cached pages and rollback. No CloudFront invalidation is needed. Browser eviction and partial media-range caching still apply: this is not guaranteed offline storage. Old versions consume S3 storage until explicitly cleaned up.

### Automated Blood upgrades

`.github/workflows/upgrade-blood.yml` checks every **three UTC days**, or manually through **Actions → Blood upgrades → Run workflow** on `main`. GitHub cron wakes a tiny gate daily; epoch-day gating keeps the actual checks three days apart across month boundaries. GitHub can delay scheduled jobs and disables public-repository schedules after 60 days without repository activity.

- Blood follows the latest stable GitHub release, never a downgrade or prerelease.
- blood-web has no releases/tags, so it follows its default branch's latest commit.
- No update means no OpenCode call. An open upgrade PR also skips the agent. Closed PRs aren't recreated for the same exact targets.
- OpenCode V2 uses **DeepSeek V4 Pro through OpenCode Go** to update pins, regenerate the lockfile, and fix compatibility issues, preserving the custom media/runtime behavior.
- `make test release` must pass before a separate publishing job pushes a new upgrade branch and opens a PR. It never force-pushes, approves, merges or deploys.
- The agent has only a read-only GitHub token and no AWS credentials/OIDC permission. The write-enabled publishing job never runs generated code and rejects changes to infrastructure, workflows, album metadata, OpenCode config, or the updater itself.

One-time model setup:

1. In [OpenCode Console](https://opencode.ai/console), use a Go/Go Plus workspace and create a service-account API key with **Models only** access. Leave **Use balance** off so exhausted Go allowances stop requests rather than charge credits.
2. Save it in this repository's **Actions secrets** as `OPENCODE_API_KEY`, or run this in your own terminal and paste the key at its secure prompt:

   ```sh
   gh secret set OPENCODE_API_KEY --repo jesses-code-adventures/doof
   ```

The `doof-blood-upgrades` service account has a **$5/month paid-spend safety budget**. Included Go usage does **not** count toward dollar budgets; it draws from your shared Go allowance. Balance fallback is disabled, so this workflow should incur no extra model charges. The Go endpoint, coding-agent user agent, and stable per-run session header are configured in `.opencode/opencode.json` and the workflow.

GitHub's **Allow GitHub Actions to create and approve pull requests** setting must be enabled; the workflow itself never approves PRs. Default workflow-token permissions can remain read-only. PRs opened with `GITHUB_TOKEN` do not start other PR-triggered workflows; the updater runs its checks before publication, and your eventual manual merge triggers the normal deployment.

If branch publication succeeds but PR creation fails, open the PR manually from that branch or remove the generated branch before retrying. The workflow deliberately never force-pushes over an existing branch.

The regular deployment and upgrade workflows share `scripts/install-blood.sh`. `workspace.blood` is the compiler-version source of truth; `scripts/blood-linux-x86_64.sha256` pins the official Linux archive checksum. OpenCode itself is pinned to 2.7.0 in the upgrade workflow. The AI call is only made after a real update is detected and requires the API secret; media files are never needed by the updater.

### Song timelines, palettes, and crowds

`base_color` is optional at song level and can be overridden by a section. Use a six-digit hexadecimal colour (`#RRGGBB`, case-insensitive). It anchors a three-colour palette: the base, an automatically derived neighbouring hue, and a complementary accent. Washes, beams and halos use different parts of the palette; the stage is not monochrome. This never tints the video itself.

```json
{
  "title": "Always there",
  "file": "audio/always there.mp3",
  "base_color": "#F2AD6D",
  "crowd": "dancing",
  "timeline": {
    "bpm": 134,
    "meter": [4, 4],
    "beat_zero_seconds": 0,
    "sections": [
      { "beat": 0, "name": "Intro", "look": "ambient", "crowd": "seated" },
      { "beat": 288, "name": "Halftime Drop", "look": "halftime", "base_color": "#C489E8", "crowd": "swaying" },
      { "beat": 416, "name": "Link", "look": "build" }
    ]
  }
}
```

This is an excerpt; `public/album.json` contains the imported section lists.

`crowd` accepts **`seated`**, **`swaying`** (the half-standing, half-dancing shuffle; default), or **`dancing`**. Set it on a song and optionally override it on individual sections, exactly like `base_color`: the next section without an override returns to the song setting. Unmapped timelines use the song setting.

Each stage has up to 24 people plus a dragon-staff spinner and a poi spinner at the sides where space permits. [Eight outfit archetypes](docs/crowd-references.md), informed by Dragon Dreaming and Earthcore photographs, mix practical camping clothes, printed shirts, flares, dark layers, ponchos, shorts and capes with the original silly onesie. Doofsticks glow, but only poi performers carry poi; props use neither fire nor strobing.

Seated people breathe, shift and fidget; dancers lift, step and shuffle their feet. Some spectators periodically leave their places, walk the lantern trails to a neighbouring stage, hang out there using its current crowd mode, and later return. Walking routes go around stage structures and keep gaps through the audience; spinners stay at their stations. Walkers are nonblocking so they cannot trap the player on a trail.

Other people gather in small conversation groups just off the trail midpoints, sitting and standing, facing each other. These groups are fixed on the path rather than travelling.

Crowds are **always animated**, with no motion setting or opt-in. Motion continues if media is buffering and freezes when the experience is paused or hidden. Other scenery still respects system Reduce Motion. A central aisle and trail setbacks preserve the thoroughfares.

- Beats are **zero-based quarter notes**, not bar numbers or seconds. Sections must be strictly increasing; each lasts until the next section, or the media ends. A section without a colour uses the song's colour, not the previous section's override.
- `beat_zero_seconds` is the signed media time at which arrangement beat 0 occurs. A positive value allows a lead-in; a negative value handles an export trimmed after arrangement beat 0. Set it to `null` (the default) to disable timeline scheduling while keeping audio-reactive lighting and the song palette.
- `meter` defaults to `[4, 4]`; it controls bar-length alternation and eight-bar phrase changes. BPM must be positive and at most 400. This version supports constant BPM and meter.
- `reactive` gives beat pulses and alternating, sweeping beams; `ambient` is a slow, softer wash; `sparse` pulses once per bar; `restrained` is quieter with two-beat pulses; `halftime` emphasizes every other beat; `build` raises intensity over its section.
- Rhythmic effects **modulate the measured audio**, not replace it with a fake beat signal. Gentle disables the added pulses, alternation and sweep while retaining slow audio response and colour choices.
- The section/lighting clock comes from each audio/video element's actual playback position, then interpolates between samples. It follows pauses, seeking and looping, independently for every stage.

The configured BPMs are **134, 100.0252, 135, 138, 78, 164** in album order. Colours and lighting looks are initial art direction. **All six offsets are provisionally 0, not calibrated against the final exports.** Sources and caveats are in [`docs/ableton-timelines.md`](docs/ableton-timelines.md).

## Food trucks

Four vans are parked beside the first few stages: **pies & sausage rolls**, **Nepalese curry**, **egg-and-bacon rolls**, and **cold beer**. Buying is free—no money. Walk up to a van, tap **Buy** or press **E**, then use the HUD's **Eat/Drink** button (or click with the mouse captured). Your hand visibly holds the item: each bite removes food, and each sip lowers the beer and foam. Food has four bites; beer has five sips. Finished items disappear. The hand/item is a lightweight SVG overlay, not extra ray-marched geometry; dragging to look still works while holding it. The pie van alternates between a pie and a sausage roll. Trucks are stylized lit vans with a glowing sign; the beer van is stocked with drinks only.

## Campsites

Suitable gaps beside the trails between stages contain small campsites.
Each has **4–7 tents, 1–3 parked cars and 2–4 camping chairs**, with tents
outnumbering cars. The outer formation is oval, mostly facing inward, with
one or two tents angled away. Layouts are seeded and repeatable; unsuitable
spots are skipped rather than blocking stage clearings, trails or food vans.
Trees and undergrowth leave the camp and its approach clear.

Visitors reserve real stagefront places and individual chairs. They walk
along the existing routes, branch into camp, sit at chair height, hang out,
and return; some chairs are occupied from the start. Music/crowd motion keeps
its existing pause behaviour. A central lantern lights the nearest camp.
Tents and cars are solid scenery, not enterable interiors; chairs and moving
NPCs remain nonblocking. Camp props render within 110 m and appear once the
environment assets have loaded, without invisible colliders during loading.

## Stage games

Small games have one registered placement each across the whole doof, **not
one per stage**. The first is **chess**: a regular waits at a table beside one
stage, with an empty chair opposite. That stage is marked **Chess** in the
pause menu’s stage directory. Walk up and press **E**, or tap **Sit down & play
chess**. The camera sits at the table while the stage’s song keeps playing.

The board opens in a large, minimal overlay with an **X** close control and
a scrolling move column on the right (below the board on narrow phones).
You play White. **Drag a piece**, or select it then a highlighted destination;
mouse, touch and keyboard work. Castling, en passant, all four promotions, checkmate,
stalemate, repetition, insufficient material and the fifty-move rule are
handled by the Blood rules engine. There is no clock. **Esc / X** leaves
the table without pausing; return to continue the same match. **New game**
asks before discarding an unfinished match. Pause/settings still pauses both.

Rules, state, opponent and board UI are all Blood/WASM, with no JavaScript
chess library, worker or service. The opponent uses ordered alpha-beta search
up to three plies deep, with capture/check-evasion extensions and basic king
safety. Thinking is split into 32 search steps per frame, capped at 4,000 nodes
per reply, so it doesn’t block the scene. Matches live
for the current page visit only; reload starts fresh. This is a casual local
opponent, not multiplayer or tournament-strength chess.

## How the mix works

Tracks loop independently and continuously while exploring. Walking away never restarts a song.

| Distance from stage | Track gain |
| --- | --- |
| 0–30 m | 100% (unfiltered) |
| 30–48 m | crossfade to silence |
| 48 m and beyond | Silent |

Full, unfiltered audio extends across a **30 m** clearing; beyond that the track crossfades to silence at earshot (48 m). Gain is linear amplitude, not perceived loudness; listening calibration with the actual masters remains important.

Two cascaded high-pass filters per stage stay at **25 Hz throughout the 30 m clearing**, then rise smoothly to **500 Hz at 38 m**, removing bass faster than the gain fade so the low end never clashes during the handover. Equal-power panners track the listener's position and heading for stereo placement only; the tone is determined purely by physical distance, so facing a stage never changes the sound. Short parameter ramps prevent zipper noise. A master compressor catches overlapping peaks, but is not a substitute for sensible track mastering.

Each stage measures its own **pre-distance-filter** bass, midrange, and treble. Bass drives its illuminated halo, light pools, and the lanterns and fairy lights nearest the stage; upper bands sweep the coloured beams through the mist. Optional musical timelines layer rhythmic patterns and section-specific palettes over that response. The Reactive default uses a fast attack and soft release; Gentle takes about 1.2 seconds and keeps beams stationary. No microphone access, generated music, fake beat clock, or flashing strobe.

## Code

### Bloodshot + Blender environment

The forest now uses Bloodshot-generated, Blender-refined meshes rather than
testing every tree at every scenery ray step. Five native-bush silhouettes each
have living and bare variants; figs retain aerial roots. Nearby leaves sway,
and ferns, broad-leaf undergrowth and forest lanterns share the instanced mesh
path. From 36–50 m, tree meshes transition to eight-view, mipmapped canopy
impostors with baked normals and depth, preserving distant foliage coverage
without tracing individual leaves. Trees render at the selected detail
resolution, independently of the adaptive scenery pass.

Bloodshot also bakes material fields, a physical twilight sky and the AgX
colour LUT. Blender bakes vertex ambient shading and directional ground
shadows; stage lights remain music-reactive. Editable sources live in
`art/environment.blend` and `tools/environment/`. Rebuild assets optionally
with `bash scripts/build-environment.sh`; ordinary builds and CI use the
checked-in assets and need neither Blender nor Bloodshot installed.
Format, provenance and limits: [`public/environment/README.md`](public/environment/README.md).

Stages, speaker stacks, light fixtures, ribbed paper lanterns, all four food
trucks and eight character outfits are also Blender-authored indexed meshes.
Characters follow the existing live joints, including seated movement, walking
and dancing; spinner props, reactive illumination and projected video remain
live. `art/festival.blend` contains editable sources and close-up inspection
cameras. Its exporter is `tools/environment/blender_festival.py`; the optional
environment build runs both exporters.
All three stage styles keep the same independent palette, timeline-lighting
and crowd settings. Canopy fabric, portal rims and totem crowns respond to
the live song/section palette; projected video remains untinted.

- `app/world.blood`: config validation, stage layout, collision checks, attenuation, bass filtering.
- `app/lighting.blood`: timeline section selection, media-clock beat patterns and palette generation.
- `app/crowd.blood`: crowd types, deterministic stagefront placement, path clearance and crowd collision.
- `app/campsites.blood`: varied camp layouts, vegetation clearings, prop collision and reserved-chair visit routes; `app/roamers.blood` supplies the shared round-trip motion.
- `app/stage_games.blood`: one-per-kind placement, clear approaches, seating and return to walking. `app/chess.blood` owns rules, match state and incremental opponent; `app/chess_view.blood` draws the board and controls.
- `app/app.blood`, `view.blood`, `exports.blood`: Blood state, movement, settings, blood-web views and WASM exports.
- `app/art.blood`: procedural fallback, shared live lighting and blood-web GPU commands; `app/festival_art.blood` instances Blender stage, character and campsite meshes.
- `app/people_art.blood`: bounded, instanced people rendering, cached animated skeletons, and shared scene depth.
- `app/trucks.blood`, `app/food_view.blood`: free purchases, bite/sip state, and the held-item view.
- `site/main.blood`: Blood static site build with blood-web's `web.build.Site`.
- `public/platform.js`, `public/bridge.js`, `app/bridge.blood`: browser/media bridge over blood-web v4's capability and typed event lanes: pointer lock, DOM focus, resize, animation frames, streaming media, Web Audio nodes, and spectrum measurement. No world, game-rule or mix-curve logic in JavaScript.
- `public/runtime/`: blood-web v4 boot/lazy runtimes from `5740507f6f6a908740f3d2f03ee45a0842894d33` (`blood-boot`, `blood-motion`, `blood-net`, `blood-host`), which create SVG and MathML elements in their DOM namespaces natively. The application's GPU adapter retains video-frame uploads, texture-binding restoration, and shared scene/actor depth. Build provenance and MIT license alongside.
- `scripts/serve.py`: local preview with bounded HTTP byte ranges so audio streams cannot occupy all connections and starve video.

```sh
blood check --all-errors
blood test app/ --show-output
blood lint
bun tests/platform.test.mjs
bun tests/gpu.test.mjs
python3 -m unittest discover -s tests -p '*_test.py'
```

With the local preview running, `bun tests/browser-check.mjs` checks shader geometry, actual instanced-person projection/animation/occlusion, style selection after moving between stages, video/fullscreen, audio, touch controls, and walking to all four vans to buy/consume every item in headless Chrome on macOS. Set `DOOF_URL=https://doof.soundsystems.dev` to test production instead. It requires Bun and Google Chrome; screenshots are written to `target/`. `DOOF_FOOD_ONLY=1` runs just the purchase/consume flow. `DOOF_PROFILE_ONLY=1` replays complete GPU frames at their actual resolutions and records initial/settled timings and live frame cadence in `target/render-performance.json`, using GPU timer queries when available.

`DOOF_RENDER_ONLY=1` checks rendering without the media/input flows. `DOOF_INVESTIGATE=1` compares distant resolutions, diagnostic shader variants, and entrance/moon/forest/trail/campsite views with whole-frame GPU timers and screenshots. See [`docs/render-investigation.md`](docs/render-investigation.md) for measurements and limitations.

## Current limits

This is a stylized forest, not photorealism. Selected detail is capped at **900,000 pixels normally, 260,000 on Low**, with device pixel ratio bounded to 1.5. A depth-guided scenery pass keeps the first **10 metres** sharp and blends to distant detail over **10–14 metres**. Distant scenery starts at half that width/height, reduces resolution below 55 fps and slowly recovers above 59 fps, never below the half-size floor. The **moon, stars, clouds, people and vegetation use selected detail independently of distant scenery**. Highlight-only bloom leaves scene detail unblurred. Isolated SDF props smaller than a coarse pixel may still be missed. Text, controls and held food stay at display resolution. Physical-phone GPU and sustained thermal performance remain untested.

Undergrowth is decorative, stays clear of stages and trails, and renders within 65 metres. Mesh placements are cached by forest cell; tree meshes dither into eight-view canopy impostors over 36–50 metres. These preserve coverage but can still alias on tiny twigs. Ground shadows approximate the nearest tree from baked directions, not a full dynamic shadow map. The old texture-cached procedural vegetation remains a loading/error fallback.

Crowds use stylized Blender meshes driven by the existing animated joints, with shared depth preserving occlusion between people and scenery. Segmented limbs are not a high-resolution blended-skin rig. Spinner props still use bounded procedural instances; procedural bodies remain a loading/error fallback. Stage lookups and atmospheric beam setup are reused until rays cross a stage-cell boundary. Shallow ground rays that exhaust their march budget fall back to the flat-plane intersection, so distant terrain fades into haze rather than turning black. Roamers follow precomputed stage-and-trail routes rather than free-roaming AI; the nearest eight roaming people are drawn. Test crowd-heavy views on actual phones before publishing.

Audio streams rather than fully decoding an entire album into WASM memory, but every configured nonempty track currently has an active looping media element while exploring. Browser decoder/network limits still apply to very large albums; virtualize distant streams if that becomes necessary. Reactive lighting updates at approximately 12 Hz and is smoothed in Web Audio.

`blood-web` itself is experimental and pinned for reproducibility. The included preview binds localhost only; use a production static host, not this Python server, for public traffic.
