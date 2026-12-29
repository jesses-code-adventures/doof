# Somewhere, after dark

A first-person listening world in **Blood 0.0.25** and **[blood-web](https://github.com/anomalyco/blood-web)**. An empty, lantern-lit Australian bush doof: varied eucalyptus canopies, scattered shrubs, slowly drifting clouds, handmade timber stages and canvas sails, fairy lights, cool mist, and a place for each song.

## Run

Requires Blood 0.0.25, Clang, `wasm-ld` (Homebrew: `brew install lld`), and Python 3.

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

- **Desktop:** WASD / arrows to walk; mouse to look; Q/E to turn; Escape or Pause for settings. Click the world to recapture the mouse. Drag to look when pointer lock is unavailable.
- **Stage video:** within 30 m of a video stage, press **F** for fullscreen; **F** or **Escape** returns to the world.
- **Touch:** left thumb pad to walk, drag the world with the other thumb to look.
- Volume and mute are always visible and also available while paused. Volume is remembered locally.
- Pause stops playback without resetting tracks. Hiding the tab also pauses it; resume explicitly.
- The pause menu has a clearing directory for directly visiting a stage, and a lower-resolution setting.
- Reduced-motion preferences freeze tree sway and drifting motes and slow cloud drift; lighting stays **Reactive by default** regardless of the motion setting.
- The pause menu's **Lighting** setting switches between **Reactive** (default) and **Gentle**. Gentle slows the response and keeps beams stationary for anyone who prefers it.

## Your tracks → your stages

Edit **`public/album.json`**, then rebuild:

```json
{
  "title": "Somewhere, after dark",
  "artist": "Your artist name",
  "songs": [
    { "title": "Always there", "file": "audio/always there.mp3", "video": "audio/always there.mp4" },
    { "title": "Another clearing", "file": "music/another.mp3" },
    { "title": "A remote track", "file": "https://your-bucket.s3.amazonaws.com/track.mp3" }
  ]
}
```

Each entry creates a stage, not a playlist item. There is no fixed song-count limit. Clearings branch out irregularly, with varied stage orientations, canopy sizes, and bent lantern trails. Connected stages are 72 metres apart; no other stage is closer. Adding entries preserves existing stage positions. An empty songs array gives an empty bush; an entry without `file` or `video` creates a silent stage.

The optional `video` uses the same source rules as `file` and **replaces it as the stage's audio source**. The same video element supplies the picture and soundtrack through the spatial mixer, so playback, pauses, and loops stay synchronized without a second audio player. Videos keep playing while you explore; approaching selects which one is displayed on its stage. Supply a video with an audio track—silent videos remain silent. Use a browser-compatible MP4 with its metadata at the start (`faststart`) for prompt streaming. Seeing uses a web MP4 retaining the original video's AAC soundtrack.

**Sources are ordinary URLs**, not an S3-specific API:

- `audio/name.mp3`: reads your supplied root `audio/` directory and copies that configured file into the build.
- Other relative paths, such as `music/name.mp3`: files inside `public/`.
- `https://…`: streamed directly by the browser, including S3/CDN and signed URLs. HTTPS sources are not downloaded by the build.
- Cross-origin sources need CORS allowing the site's origin (`GET` / `HEAD`, and byte ranges for seeking). Signed URLs must remain valid for the listening session. The static config is public: never put AWS credentials in it.

The six supplied MP3s are configured already. Source audio and generated builds are ignored by Git; deploy `dist/`, and keep your audio files backed up separately. Only use music you have permission to publish.

## How the mix works

Tracks loop independently and continuously while exploring. Walking away never restarts a song.

| Distance from stage | Track gain |
| --- | --- |
| 0–30 m | 100% (unfiltered) |
| 30–48 m | crossfade to silence |
| 48 m and beyond | Silent |

Full, unfiltered audio extends across a **30 m** clearing; beyond that the track crossfades to silence at earshot (48 m). Gain is linear amplitude, not perceived loudness; listening calibration with the actual masters remains important.

Two cascaded high-pass filters per stage stay at **25 Hz throughout the 30 m clearing**, then rise smoothly to **500 Hz at 38 m**, removing bass faster than the gain fade so the low end never clashes during the handover. Equal-power panners track the listener's position and heading for stereo placement only; the tone is determined purely by physical distance, so facing a stage never changes the sound. Short parameter ramps prevent zipper noise. A master compressor catches overlapping peaks, but is not a substitute for sensible track mastering.

Each stage measures its own **pre-distance-filter** bass, midrange, and treble. Bass drives its illuminated halo, light pools, and the lanterns and fairy lights nearest the stage; upper bands shift the stage's hue and sweep the coloured beams through the mist. The Reactive default uses a fast attack and soft release; Gentle takes about 1.2 seconds and keeps beams stationary. No microphone access, generated music, fake beat clock, or flashing strobe.

## Code

- `app/world.blood`: config validation, stage layout, collision checks, attenuation, bass filtering.
- `app/app.blood`, `view.blood`, `exports.blood`: Blood state, movement, settings, blood-web views and WASM exports.
- `app/art.blood`: procedural 3D fragment shader and blood-web GPU commands. No external 3D assets.
- `site/main.blood`: Blood static site build with blood-web's `web_build.Site`.
- `public/platform.js`: narrow browser bridge via official blood-web hooks/ports: pointer lock, streaming media, Web Audio nodes, and spectrum measurement. No world or mix-curve logic in JavaScript.
- `public/runtime/`: blood-web DOM/GPU adapters, based on `0cad9e775519704e4b986a0b8c9a15ffa6078bd4`; the GPU adapter adds video-frame uploads with preserved texture bindings. MIT license alongside.
- `scripts/serve.py`: local preview with bounded HTTP byte ranges so audio streams cannot occupy all connections and starve video.

```sh
blood check --all-errors
blood test app/ --show-output
blood lint
bun tests/platform.test.mjs
bun tests/gpu.test.mjs
python3 -m unittest discover -s tests -p '*_test.py'
```

## Current limits

This is a procedural, stylized first version, not a photorealistic forest. The ray-marched view caps internal resolution for device performance. Test on actual phones before publishing.

Low shrubs are decorative, stay clear of stages and trails, and render within 65 metres to limit mobile GPU cost. Vegetation placement is cached in a texture rather than recalculated at every ray step.

Audio streams rather than fully decoding an entire album into WASM memory, but every configured nonempty track currently has an active looping media element while exploring. Browser decoder/network limits still apply to very large albums; virtualize distant streams if that becomes necessary. Reactive lighting updates at approximately 12 Hz and is smoothed in Web Audio.

`blood-web` itself is experimental and pinned for reproducibility. The included preview binds localhost only; use a production static host, not this Python server, for public traffic.
