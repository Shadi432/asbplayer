# What this fork changes

This is a fork of [asbplayer](https://github.com/asbplayer/asbplayer). It is the upstream code at a release tag with a few commits on top. Everything not listed here works exactly as in upstream, and upstream's [README](README.md) still applies.

**Based on:** upstream `v1.24.0`

To see the exact difference from upstream:

```sh
git log --oneline v1.24.0..main
git diff v1.24.0 main --stat
```

## User guide

### Setup checklist

Do these once after installing the extension, or after resetting your settings.

1. **Language Hub URL.** Settings → Misc → **Language Hub URL**. Enter your Hub's base address, for example:

   ```text
   http://127.0.0.1:8790
   ```

   - It must start with `http://` or `https://`. This is **not** a WebSocket (`ws://`) address.
   - Give only the base address, with no path after it. The extension adds `/api/asbplayer/plan` itself.
   - `8790` is the port the fork assumes. If your Hub runs on another port, use that one.
   - Leave the field empty to turn the Hub integration off.
2. **WebSocket client, for the Hub's Library.** Settings → Misc → turn on **Enable WebSocket client** and set **WebSocket Server URL** to:

   ```text
   ws://127.0.0.1:8790/asbplayer/ws
   ```

   This is a separate connection from step 1. See [Two connections to the Hub](#two-connections-to-the-hub).
3. **Language Hub badge.** Settings → Misc → **Show the Language Hub badge on the video**. On by default.
4. **Word field from selection.** Settings → Anki → **Fill Word field from subtitle selection**, under the Word field. On by default. Your Anki note type needs a Word field chosen there.
5. **Playback that follows the Hub.** On the Playback tab, either import the [i+1 mining recipe](https://docs.asbplayer.dev/docs/guides/recipes/#i1-mining) or set it up by hand:
   - Set up dictionary settings for your subtitle track (Annotation tab).
   - In the track's dictionary playback rules, tick at least one status or state for each feature you want: auto-pause, repeat, condensed or fast-forward. Which ones doesn't matter while a Hub plan is loaded.
   - Turn on the matching play mode.
6. **Check it works.** Open a YouTube or Bilibili video that your Hub has analysed. The badge should say `Hub i+1: X of Y lines`. If it ends in `· asbplayer rules`, see [Language Hub integration](#3-language-hub-integration-playback-follows-your-own-n1-lines) for the reasons.

### Two connections to the Hub

asbplayer and the Language Hub talk over two separate connections, both to the Hub on port 8790. You need both.

| Setting (Misc) | Value | Direction | Used for |
| --- | --- | --- | --- |
| Language Hub URL (this fork) | `http://127.0.0.1:8790` | asbplayer asks the Hub | The N+1 plan: the badge and the playback modes |
| WebSocket Server URL (upstream), client on | `ws://127.0.0.1:8790/asbplayer/ws` | The Hub sends commands to asbplayer | Library **Open** and **Load into active tab** load the subtitle tracks into the tab; **Take subtitles from asbplayer…** reads them back |

**About the WebSocket:**

- The WebSocket client is an upstream asbplayer feature. This fork doesn't change it.
- asbplayer connects out to the Hub. The Hub then sends commands down that connection (`load-subtitles`, `get-subtitles`, `get-bound-media`).
- Upstream's default, `ws://127.0.0.1:8766/ws`, is for upstream's own external tool. With that default, the Hub says "asbplayer isn't connected".

### Settings added by this fork

| Setting | Where | Default | What it does |
| --- | --- | --- | --- |
| Language Hub URL | Misc | empty (off) | Base `http://` address of your Language Hub |
| Show the Language Hub badge on the video | Misc | on | Shows the plan status badge in a corner of the video |
| Fill Word field from subtitle selection | Anki | on | Mining with a selection fills the card's Word field |

All three are in the settings import/export schema (`common/settings/import-export/settings-import-export.ts`), so exported settings re-import cleanly.

### Keyboard shortcuts

| Shortcut | Default | Where to change it | Fork change |
| --- | --- | --- | --- |
| Show/hide the Language Hub badge | Shift+H (⇧+H on macOS) | Settings → Keyboard Shortcuts | New in this fork |
| Mine subtitle and open Anki dialog | Ctrl+Shift+X | `chrome://extensions/shortcuts` | Fills the Word field from your selection |
| Export card | not set | `chrome://extensions/shortcuts` | Fills the Word field from your selection |

**Badge shortcut details:**

- It only works while a Language Hub URL is set. Otherwise the key goes to the page as normal.
- Each press saves the choice, so it applies on every video and tab.
- If it does nothing after upgrading, an older build may have saved it as blank. Set it once under Keyboard Shortcuts.

**Mining with a selection:**

1. Select a word in the subtitles with the mouse: on the video, in the side panel or in the website player.
2. Press a mining shortcut from the table.

Copy-only mining ignores the selection.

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

### 4. Recipe import links no longer vanish

In upstream, a recipe **Import** link could flash its dialog for half a second and close. This happened when a settings profile was active:

1. The dialog opened and removed the recipe from the address straight away.
2. The profile finished loading, which rebuilt the settings screen and dropped the dialog.
3. With the recipe gone from the address, nothing reopened it.

In this fork, the recipe stays in the address until you import or cancel, so a rebuilt screen reopens the dialog.

**Limitation:** the docs' Import buttons open upstream's hosted `app.asbplayer.dev`, which doesn't have this fix. Use the extension's own settings page instead:

1. Right-click **Import** → **Copy link address**.
2. Keep the part from `#playback?recipe=` to the end.
3. Add it straight after `chrome-extension://<extension id>/options.html` and open that. The ID is shown on the asbplayer card in `chrome://extensions`.

Code: `common/components/RecipeSettings.tsx`.

## Building

Same as upstream; see [README](README.md#building). The Chrome build is:

```sh
pnpm install
pnpm --filter @project/extension build
```

The unpacked extension is in `extension/.output/chrome-mv3`. Load it from `chrome://extensions` with Developer mode on and **Load unpacked**.

## Moving to a new upstream release

```sh
git fetch upstream --tags
git branch backup/main-before-<version> main
git rebase <version-tag> main
```

Resolve conflicts, then check with `pnpm install`, `pnpm --filter @project/extension compile` and `npx jest` in both `common/` and `extension/`. Push with `git push --force-with-lease origin main`, and update **Based on** at the top of this file.

Conflicts most often show up in:

- `common/settings/import-export/settings-import-export.ts`. Re-add this fork's four settings to the schema.
- `extension/src/services/binding.ts`.
- `common/playback/playback-engine.ts`.
