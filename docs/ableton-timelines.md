# Album timing sources

Extracted from the non-backup `.als` sets under the supplied `emotive drones` library. Ableton projects were read only; no sessions or musical content were changed.

| Song | BPM | Source |
| --- | --- | --- |
| Always there | 134 | `always there c min 135bpm Project/always there c min new live.als` |
| Call me | 100.0252 | `call me Project/call me phillips street.als` |
| Living hell remix | 135 | `living well Project/living well.als` |
| Pollen | 138 | `pollen Project/pollen live 11.als` |
| Seeing | 78 | `seeing Project/seeing.als` |
| Things change | 164 | `things change Project/things change live 11.als` |

`living well.als` is the newest primary set in its project (filesystem modification time: December 28, 2024). `living hell remix 2.als` is January 11, 2024; the older `living hell remix.als` is January 1, 2024 and uses 132 BPM.

Seeing's `seeing video sync.als` uses a 138 BPM grid around unwarped imported media. Its grid was not used as the song tempo; the user confirmed 78 BPM.

All inspected master tempo envelopes contained only an initialization value, not tempo changes. The sets use 4/4. Locator positions are zero-based quarter-note beats, including the fractional locator in Seeing. Named sections were imported for Always there, Call me and Seeing. The other three have no arrangement locators; no section boundaries were invented for them.

**Alignment is provisional:** every configured `beat_zero_seconds` is currently 0, assuming the export starts at Ableton arrangement beat 0. This has not been checked against the released MP3s or Seeing's video soundtrack. Adjust the signed offset to align each export; use `null` to disable timeline scheduling until calibrated. Sections from a differently edited bounce may need their positions updated as well.

Song colours, section colour overrides and lighting `look` choices are editable art direction, not information extracted from Ableton. Each base colour generates a neighbouring hue and complementary accent, rather than making every light monochrome.
