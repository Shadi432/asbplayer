# What this fork changes

This is a fork of [asbplayer](https://github.com/asbplayer/asbplayer). It is the upstream code at a release tag with a few commits on top. Everything not listed here works exactly as in upstream, and upstream's [README](README.md) still applies.

**Based on:** upstream `v1.24.0`

To see the exact difference from upstream:

```
git log --oneline v1.24.0..main
git diff v1.24.0 main --stat
```

## Changes

### 1. Fill the Word field from a subtitle selection ("one-click" mining)

Select a word in the subtitles with the mouse, then press a mining shortcut. The selected text goes into the Anki card's **Word** field.

- **Shortcuts it applies to:** the mining shortcuts that open the Anki dialog or export a card directly. Copy-only mining is unchanged.
- **Where you can select:** the on-video subtitles (extension), the side panel's subtitle list, and the website player's subtitles and subtitle list.
- **Checks:** the selection must be text from the mined subtitle or the subtitles around it. If it isn't, the Word field is left blank and a notification says so.
- **Setting:** Anki settings → **Fill Word field from subtitle selection**, under the Word field. It is on by default.

Main code: [common/selection/subtitle-selection.ts](common/selection/subtitle-selection.ts). It is wired in from `extension/src/services/binding.ts`, `extension/src/ui/components/SidePanel.tsx` and the website player components (`common/app/components/`).

### 2. Rerecord audio stays on the selected interval

Upstream's rerecord could drift from the selected interval, sometimes into the next subtitle, especially on YouTube. In this fork:

- **Start:** playback waits for the seek and for the recorder to start before it plays.
- **Stop:** the recording stops when the video reaches the end of the selection, not on a timer.
- **Audio end time:** no longer divided by the playback rate.

Code: `extension/src/handlers/video/rerecord-media-handler.ts` and `extension/src/services/binding.ts`.

### 3. Language Hub integration: playback follows your own N+1 lines

asbplayer can follow the N+1 lines from your own Language Hub instead of its own word-status rules. This applies on YouTube, Bilibili, bilibili.tv and MangoTV.

**How it works**

1. You set a **Language Hub URL** in the misc settings tab. Leave it empty to turn the feature off.
2. On a supported video, the extension calls `GET <hub>/api/asbplayer/plan?url=<canonical video URL>`.
3. The Hub's N+1 lines are matched to the loaded subtitles, by text similarity within 15 seconds.

**Features that follow the Hub's lines** (instead of counting word statuses)

| Feature | What it does with the Hub plan |
| --- | --- |
| Auto-pause | Pauses on the N+1 lines |
| Repeat | Repeats the N+1 lines |
| Condensed | Plays only the N+1 lines |
| Fast-forward | Treats the N+1 lines as the lines to stop on |
| Select on pause | Selects the N+1 word |

**When a feature follows the plan.** All of these must be true:

- The subtitle track has dictionary settings.
- The feature has at least one status or state rule ticked. Which ones doesn't matter while a plan is loaded.
- The matching play mode is on.

**What the plan does not change:** word colouring and annotations, and word-visibility (blur) rules. These still come from asbplayer's own dictionary (Yomitan and Anki statuses).

**Fallback:** if there is no usable plan, asbplayer's normal rules apply. That happens when the video is not in the Hub's Library, has not been analysed, the Hub is unreachable, or no lines match the subtitles.

**Badge:** a badge on the video shows the plan's state. For example, `Hub i+1: 12 of 15 lines` means the plan is applying. A message ending in `· asbplayer rules` means the fallback is in use. To hide or show the badge:

- **Shortcut:** Shift+H (⇧+H on macOS). You can change it under Keyboard Shortcuts.
- **Setting:** **Show the Language Hub badge on the video**, in the misc settings tab.

**Main code**

| File | Role |
| --- | --- |
| `common/playback/plan/external-plan.ts` | Matches plan lines to subtitles |
| `common/playback/plan/playback-plan.ts` | Plan input for playback features |
| `extension/src/controllers/hub-plan-controller.ts` | Fetches the plan, rematches lines, drives the badge |
| `extension/src/handlers/video/hub-plan-handler.ts` | Background HTTP call to the Hub |
| `common/src/message.ts` | Hub API response types |

## Settings added by this fork

| Setting | Default | Where |
| --- | --- | --- |
| `fillWordFromSubtitleSelection` | on | Anki settings |
| `languageHubUrl` | empty (off) | Misc settings |
| `languageHubBadge` | on | Misc settings |
| `toggleLanguageHubBadge` shortcut | Shift+H | Keyboard Shortcuts |

All four are in the settings import/export schema (`common/settings/import-export/settings-import-export.ts`), so exported settings re-import cleanly.

## Building

Same as upstream; see [README](README.md#building). The Chrome build is:

```
pnpm install
pnpm --filter @project/extension build
```

The unpacked extension is in `extension/.output/chrome-mv3`. Load it from `chrome://extensions` with Developer mode on and **Load unpacked**.

## Moving to a new upstream release

```
git fetch upstream --tags
git branch backup/main-before-<version> main
git rebase <version-tag> main
```

Resolve conflicts, then check with `pnpm install`, `pnpm --filter @project/extension compile` and `npx jest` in both `common/` and `extension/`. Push with `git push --force-with-lease origin main`, and update **Based on** at the top of this file.

Conflicts most often show up in:

- `common/settings/import-export/settings-import-export.ts`. Re-add this fork's four settings to the schema.
- `extension/src/services/binding.ts`.
- `common/playback/playback-engine.ts`.
