# Editor

Create, edit, convert and password-protect documents, spreadsheets, presentations, SQLite databases, photos, video and audio, in the browser or as an installed desktop
app for Windows and macOS. Everything runs on the user's device: no file is ever uploaded, and
there is no server to run. (The one exception is the optional coding agent in licensed desktop
copies, which sends what you ask it, and the files it reads, to the model you pick.)

| | |
|---|---|
| **Open & edit** | Word (.docx, .doc), PDF, OpenDocument (.odt), Rich Text (.rtf), Markdown, HTML, plain text |
| **Word-style editing** | Ribbon with Home / Insert / Draw / Design / Layout tabs (table grid picker, symbols, date & time, document themes, margin presets). Headings, fonts, sizes, colours, highlight, alignment, lists, tables (merge/split), images, links, page breaks, page size/orientation/margins |
| **Spreadsheets** | Open Excel (.xlsx, .xlsm, .xltx), CSV and TSV; start one from **Blank document** by picking Excel, CSV or TSV in the format menu (bottom left), which also converts documents ↔ spreadsheets (tables become sheets; a sheet becomes a table). Excel / Google Sheets-style editor: formula bar with 400+ functions, multiple sheets, cell formatting (fonts, colours, borders, alignment, wrap, rotation), number formats (currency, percent, dates…), merge, freeze panes, insert/delete/hide rows and columns, sort, filter, find & replace, fill handle, copy/paste, undo. Ribbon tabs: Home, Insert, Formulas (AutoSum), Data (sort, remove duplicates, text to columns), View (freeze / unfreeze panes). Large workbooks (150 MB, 1M+ rows, up to ~25M cells) are read and written as a stream. **Save as → SQLite database** turns each sheet into a table (asks for the heading row or column names when they aren't clear) |
| **Presentations** | Open and save PowerPoint (`.pptx`; `.ppsx` and `.potx` open too), including Google Slides and Keynote decks exported as PowerPoint; start one with **New → Blank presentation**. PowerPoint-style editor: slide list with drag to reorder, six layouts, rich text with bullets, numbering and links, 24 shapes, pictures, lines and arrows, tables, column / bar / line / pie charts with editable data, fills, outlines, shadows, rotate / align / distribute with snap guides, seven themes, slide sizes and backgrounds, speaker notes, slide transitions and a full-screen slide show (F5). **Save as** PowerPoint, PowerPoint show, PDF or PNG pictures. Opens and saves password-protected presentations. Find and replace, slide sorter. SmartArt, media, special chart types and object animations are not edited (shown as placeholders and left out on save) |
| **Databases** | Open SQLite files (`.sqlite`, `.sqlite3`, `.db`, `.db3`, up to 2 GB); browse tables and views, edit cells, add/delete rows, run SQL. The file is edited in memory on this device and written back on Save. LiteDB `.db` files open with collections as tables; LiteDB 3/4 files are saved back in place in LiteDB's own format (untouched documents byte for byte, field types kept, indexes rebuilt, `.bak` of the original on first save), LiteDB 5 files open as a copy saved as SQLite |
| **PDF editing** | Edit existing text, add text, images, links, shapes, lines, freehand drawing/signature, highlights, white-out; insert blank pages or pages from another document at any position; delete, duplicate, reorder (drag) and rotate pages |
| **Coding agent** (licensed desktop app) | An AI agent beside the code editor and opened folders (**Agent** button, View ▸ Coding Agent, Ctrl+Shift+A). Pick any of OpenUncensored's 60+ models from a dropdown. **Agent** mode reads, searches and changes the project's files, showing each change as a diff to apply or reject; **Chat** mode answers questions about the file on screen (or the selection) with code you can insert in one click. Requires an activated license; messages and the files the agent reads go through Editor's license server to OpenUncensored, with daily limits per license |
| **Git & GitHub** (desktop app) | Every opened folder has a **Files \| Git** switch; a file opened on its own has a **Git** button at the bottom left of the status bar. Both show the repository's changed files: diff, stage, unstage, discard, commit (amend, commit & push), pull / push / fetch with a sync button, and conflict handling (continue / skip / abort a merge, rebase or cherry-pick). The ⋯ menu adds branches (switch, create, rename, delete, merge, rebase), history (check out, branch or tag here, cherry-pick, revert, reset), remotes, stashes, tags, worktrees, clone (also **Open ▸ Clone repository…**), init, your commit name and email, and **Run git command** for anything else. **Sign in with GitHub** (or a personal access token) to list and clone your repositories, push and pull without a password and open pull requests. **Clone or download repository…** takes any link (`owner/repo`, a GitHub page or `…/tree/branch/folder` link, GitLab / Bitbucket pages, SSH URLs, a pasted `git clone` command) and clones it, copies just its files (optionally only one folder, optionally as a new repository; no git needed for GitHub) or saves a .zip. **Publish folder to GitHub…** creates a public or private repository (yours or an organization's) from any folder, initializing it and making the first commit when needed, and pushes it. Uses the git installed on the computer |
| **Folders & code** | **Open ▸ Open folder** (Ctrl+Shift+O) opens a whole folder or code repository with a file tree beside the tabs: open, create, rename and delete files (the desktop app deletes to the recycle bin / Trash). Source and config files (TypeScript, Python, JSON, YAML, Go, Rust, Java, C/C++, C#, PHP, Ruby, SQL, shell, Dockerfile and many more) open in the code editor with syntax highlighting and are saved as text under their own extension. **Preview / Split** on an HTML, CSS or JS file runs the page with everything it references in the folder (stylesheets and their imports, scripts, ES modules, images, fonts, media), including unsaved changes in open tabs; stylesheets and scripts are previewed in the page they belong to, and links between pages work. The preview is sandboxed and offline |
| **Photos** | Open JPEG, PNG, WebP, AVIF, HEIC/HEIF (iPhone), JPEG XL, GIF, TIFF, BMP, ICO and SVG. Crop (with aspect presets), rotate, flip, straighten, resize; exposure, contrast, highlights/shadows, saturation, warmth, hue, vignette, sharpen, blur; one-click filters; text, arrows, shapes, freehand drawing, stickers; redact faces, plates or text (pixelate / blur / black box) |
| **Video & audio** | Open MP4, MOV, WebM, MKV, TS, MP3, M4A, WAV, FLAC, OGG/Opus, AAC, plus legacy AVI, WMV, FLV, MPEG, 3GP, OGV, WMA, AIFF, AMR. Trim, crop, rotate, flip, resize, change frame rate; colour look and filters; text overlays with timing; fade in/out; volume or mute; save a frame as a picture or edit it in the photo editor |
| **Vector Studio** (desktop app only) | Illustrator-style editor for **.svg** and Adobe Illustrator **.ai** files: pen, curvature, pencil, blob brush, line and shape tools; direct selection of anchors and handles; pathfinder (unite, minus front/back, intersect, exclude, divide, trim, merge, crop, outline), shape builder, scissors, eraser, outline stroke, offset, simplify, join; clipping masks and compound paths; swatches, colour harmonies, linear and radial gradients, gradient mesh; point, area and on-a-path type with character and paragraph styles, text to outlines; image placing and tracing; layers; multiple artboards; saves SVG (fully re-editable), .ai, PDF, PNG, JPEG, WebP |
| **Pro Photo** (desktop app only) | Photoshop-style workspace: layers (pixel, text, shape, fill) with 16 blend modes, opacity, masks and lock; non-destructive adjustment layers (Curves, Levels, Hue/Saturation, Color Balance, Black & White, Exposure, Brightness/Contrast, Vibrance, Photo Filter, Invert, Threshold, Posterize); marquee, lasso and magic-wand selections with add/subtract/intersect, feather and invert; brush, eraser, clone stamp, spot healing, dodge/burn, gradient and paint bucket; filters (Gaussian blur, unsharp mask, noise, median, motion blur, emboss, find edges); image/canvas size, rotate, crop; open and save layered **.psd** |
| **Studio** (desktop app only) | After Effects / Premiere-style video and audio editing: multi-track timeline (move, trim, split, snap, linked picture + sound, lock/hide/mute/solo); titles and colour layers; keyframed position, scale, rotation and opacity with easing; blend modes, fades, blur, drop shadow, colour grading and looks, chroma key (green screen); mixing console per audio track (EQ with low/high cut, shelves and parametric mid, compressor, delay, reverb, pan, fader, meters), master limiter and loudness normalization to −14/−16/−23/−24 LUFS; clip gain, fades and volume automation; waveform editor (cut/copy/paste, silence, gain, normalize, fades, reverse, noise gate, noise-profile noise reduction); export to MP4, WebM, MOV, MKV, TS or audio formats |
| **Saving** | **Save** writes back to the file you opened, in its own format (documents, spreadsheets, PDFs, photos, Photoshop files, video and audio, Studio projects); **Save as / Convert** makes a copy or changes the format. **Auto-save** (on by default; status bar or desktop File menu) saves every change to the file a moment after you stop. **Recent** (and the desktop File ▸ Open Recent menu and the start screen) reopens recently used files; the × beside a file (or File ▸ Open Recent ▸ Remove from List) takes it off the list |
| **Appearance** (desktop app) | **View ▸ Appearance**: Use System Setting, Light or Dark (remembered), and **Switch to Light / Dark Mode** (Ctrl+Shift+L). The whole app follows it at once, including native menus and dialogs and the spreadsheet grid |
| **Tabs** | Every file opens in its own tab (open or drop several at once); switching tabs keeps each file's undo history and position. A dot on a tab means unsaved changes; closing it asks first. Middle-click closes a tab; on the desktop Ctrl+W closes and Ctrl+Tab / Ctrl+Shift+Tab switch. The **Editor** logo goes to the home screen without closing anything, and the home screen lists the open files |
| **Convert** | Documents ↔ documents (incl. PDF ↔ DOCX); spreadsheets ↔ .xlsx, CSV, TSV; photos ↔ any photo format or PDF; video ↔ MP4 (H.264/HEVC/AV1/VP9), WebM, MOV, MKV, TS, animated GIF, AVI, WMV, FLV, MPEG, 3GP, OGV; video or audio → MP3, M4A, WAV, FLAC, OGG, Opus, AAC |
| **Passwords** | Open Word, Excel and PDF files protected by Office, Acrobat or other tools (with the password); save password-protected DOCX and XLSX (Office AES-256) and PDF (AES-256, with optional permission restrictions) |

**User guide:** the app has a built-in, searchable guide covering every feature, with
step-by-step walkthroughs for Studio (timeline, keyframes, green screen, waveform repair,
mixing, loudness) and Pro Photo. Open it with **Help ▸ User Guide** (desktop menu or the
in-app Help button), **F1** (it opens at the page for the file in front of you), the link on
the start screen, or a `#help/<page>` address such as `#help/studio-keyframes`. Its text lives
in `src/ui/help/content.tsx`; keep button and menu names there in step with the UI.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design.

## Development

Requires Node 20+.

```bash
npm install
```

```bash
npm run dev
```

The app opens at http://localhost:5173. Other scripts:

| Script | What it does |
|---|---|
| `npm test` | Runs the converter, PDF and encryption test suites (vitest) |
| `npm run typecheck` | Type-checks everything |
| `npm run build:web` | Builds the static web app into `dist/` |
| `npm run electron:dev` | Runs the desktop app against the dev server |
| `npm run dist:win` / `npm run dist:mac` | Builds the signed installers into `release/` |

`npm install` runs `scripts/copy-runtime-assets.mjs`, which copies the pdf.js assets and the
ffmpeg.wasm core into `public/` so they are served by the app itself and never fetched from a
CDN.

## Adding it to the portfolio site (Next.js on Vercel)

The web build is a plain static bundle, so it doesn't need to live inside the Next.js app.

### Option A (recommended): separate Vercel project plus a rewrite

1. Push this repository to GitHub and import it into Vercel as a new project. `vercel.json`
   already sets the build command and output folder.
2. In that project's **Settings → Environment Variables**, set `VITE_BASE` to `/editor/`, then redeploy.
3. In the portfolio's `next.config.js`, proxy `/editor` to it:

   ```js
   /** @type {import('next').NextConfig} */
   module.exports = {
     async rewrites() {
       return [
         { source: '/editor', destination: 'https://YOUR-EDITOR-PROJECT.vercel.app/editor/' },
         { source: '/editor/:path*', destination: 'https://YOUR-EDITOR-PROJECT.vercel.app/editor/:path*' },
       ];
     },
   };
   ```

   The editor now appears at `https://your-portfolio.com/editor`, and each project deploys on its own.

### Option B: copy the build into the portfolio's `public/` folder

```bash
npx cross-env VITE_BASE=/editor/ npm run build:web
```

Copy `dist/*` into `<portfolio>/public/editor/`, then add
`{ source: '/editor', destination: '/editor/index.html' }` to the portfolio's rewrites.

Link to it from a project card, or embed it in a page with
`<iframe src="/editor/" style={{ width: '100%', height: '80vh', border: 0 }} />`.

**Saving on the web:** Chrome and Edge use the File System Access API, so **Save** writes back to
the opened file. Firefox and Safari download a copy instead.

## Desktop installers

`npm run dist:win` builds an NSIS installer (x64 + arm64). `npm run dist:mac` builds a universal DMG
plus a ZIP (the ZIP is used for auto-updates). macOS builds must run on a Mac.

### Making the installers trusted ("secure downloadable installer")

Unsigned installers trigger SmartScreen and Gatekeeper warnings. Signing is configured; supply
credentials through environment variables (CI secrets), never in the repo:

| Platform | What you need | Environment variables |
|---|---|---|
| Windows | An OV/EV code-signing certificate (.pfx), **or** Azure Trusted Signing | `CSC_LINK` (path or base64 of the .pfx), `CSC_KEY_PASSWORD`, or the `AZURE_*` variables for Trusted Signing |
| macOS | Apple Developer ID Application certificate + notarization | `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |

What the build does to harden the app:

- Installers and app binaries are signed with SHA-256 and timestamped. The macOS app uses the
  hardened runtime and is notarized by Apple.
- Electron fuses are flipped at package time: no `ELECTRON_RUN_AS_NODE`, no `--inspect`, no
  `NODE_OPTIONS`, ASAR integrity validation on, and the app loads only from its ASAR.
- Auto-updates come from GitHub Releases over HTTPS. `electron-updater` checks the update's
  signature before installing it. Set `build.publish` in `package.json` to your repository.
- At runtime the renderer is sandboxed, can only reach files the user picked, cannot navigate
  away or open new windows, and is blocked from making any network request. The only network
  traffic besides updates is license activation and the coding agent (below), both made by the
  main process and both to the license server, plus what the user does with Git (below).

### Git (desktop only)

The Git panel (`src/ui/git/`) runs the **git installed on the computer** from the main process
(`electron/git.ts`, `electron/git-runner.ts`); without git it says how to install it.

- The renderer names a repository only by an opened folder's id or an opened file's token,
  like every other file call. Clone destinations and worktree folders are picked in native
  dialogs in the main process.
- git is started without a shell, with argument lists the main process builds. Branch, tag,
  remote and stash names, URLs and paths are checked first (`src/core/git/parse.ts`); paths go
  after `--` as literal pathspecs. `ext::`/`fd::` transports are refused, `core.fsmonitor` is
  off and diffs never use an external diff tool, so a repository's config can't run programs
  during routine refreshes. Hooks still run on commit, as in any git client.
- **Run git command** shows the exact command in a native confirmation dialog before running
  it, so only the user can run an arbitrary command.
- git never waits on a terminal prompt. Sign-in uses the system's credential helper (Git
  Credential Manager, SSH keys) or, for github.com, the **GitHub account** the user connects
  (`electron/github.ts`): its token is checked against `api.github.com`, encrypted with the OS
  keychain (`safeStorage`) and handed to git through a credential helper that reads it from the
  environment (never the command line). GitHub requests use their own session limited to
  `api.github.com`, the two device-flow sign-in endpoints and `codeload.github.com` (archives).
- **Clone or download repository…** reads links with `parseRepoLink` (`src/core/git/parse.ts`).
  *Copy files* of a GitHub repository downloads its zipball and unpacks it in the main process
  (`electron/zip-extract.ts`: entries that would land outside the folder are refused, symbolic
  links are skipped, size limits apply); other hosts use a shallow clone with `.git` removed.
- **Publish folder to GitHub…** / the GitHub tab's *Create a repository* runs `git init`, commits
  everything not ignored (using the GitHub account's name and no-reply email only if git has no
  identity yet), creates the repository through the API (`/user/repos` or `/orgs/{org}/repos`),
  adds it as `origin` (or `github`) and pushes with upstream tracking.

#### Setting up "Sign in with GitHub"

Signing in uses GitHub's [OAuth device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow),
the same way GitHub's own CLI signs in, so the app holds no client secret:

1. On GitHub: **Settings ▸ Developer settings ▸ OAuth Apps ▸ New OAuth App** (or an
   organization's). Any homepage and callback URL will do (the callback isn't used). After
   creating it, tick **Enable Device Flow** and save.
2. Put its **Client ID** in `package.json` as `"githubOAuthClientId"`, or set the
   `GITHUB_CLIENT_ID` environment variable when running `npm run electron:build` / `dist:*`
   (`scripts/build-electron.mjs` builds it in). For `npm run electron:dev` you can also set
   `FILE_EDITOR_GITHUB_CLIENT_ID` when starting the app.

Without a client ID the **Sign in with GitHub** button is hidden and users connect with a
personal access token instead; everything else works the same. The app asks for the `repo`,
`workflow` and `read:org` scopes (private repositories, pushing workflow files, listing your
organizations for *Create a repository*).
- After a checkout, pull, stash or discard, open code tabs without unsaved changes are re-read
  from disk.

### Licenses (desktop only)

The desktop app can be activated with a lifetime license bought at
`license.bretttomita.com` (one license, one device, for life). The **coding agent** is the only
feature that needs a license; everything else works without one. The web version never asks.

- **Help → Enter License Key…** opens the license dialog (`src/ui/license/LicenseDialog.tsx`).
- `electron/license.ts` (main process) sends the key and a device id to
  `https://license.bretttomita.com/api/license/activate`, verifies the Ed25519-signed token it
  gets back against `LICENSE_PUBLIC_KEY`, and stores it in `license.json` in the app's user-data
  folder. The device id is a SHA-256 of the OS machine id; the raw id never leaves the computer.
  The token only verifies on the device it was issued for.
- An activated app checks `/api/license/status` whenever it checks for updates (on launch, every
  few hours, and **Help → Check for Updates…**), so a refund or revoke is applied on that same
  cadence (window title, Help menu, and a notice). Opening **Help → View License Info…** also
  forces a check. A revoked or inactive license is removed from this computer (the local
  `license.json` is cleared). Offline, nothing changes.
- License requests use their own in-memory Electron session that can reach only the license
  server; the app's main session still blocks all network access.
- `LICENSE_PUBLIC_KEY` must match the server's `LICENSE_SIGNING_PRIVATE_KEY` (Admin → Licenses
  on the portfolio site shows the server's public key). If you rotate the server key, update
  the constant and ship a new build; licenses activated under the old key then need
  re-activating (same key, same device works).
- For local testing, `FILE_EDITOR_LICENSE_API=http://localhost:3000` points an unpackaged dev
  build at a local portfolio server (packaged builds ignore it). The server side is documented
  in the portfolio repo's `docs/license.md`.

### Coding agent (licensed desktop copies)

The **Agent** panel (`src/ui/agent/`) runs coding sessions against
[OpenUncensored](https://openuncensored.com/agents.md)'s OpenAI-compatible API
(`https://api.openuncensored.com/v1`). Licensed users pick the model from a dropdown filled from
`GET /v1/models`.

- **Through the license server.** The app holds **no API key**. `electron/agent.ts` (main
  process) sends each request to the license server (`/api/agent/models`, `/api/agent/chat`)
  with this computer's activation token and device id. The server checks the license, applies
  the usage limits, adds the OpenUncensored key and streams the answer back. The key lives only
  in the server's `OPENUNCENSORED_API_KEY` environment variable; rotating it needs no app
  update. Setup, limits and the admin view are in the portfolio repo's `docs/license.md`.
- **Licensed copies only.** The app also refuses to send anything without an active license
  on this computer, so unlicensed copies make no requests; the server's check is the one that
  can't be bypassed. When the server says a license is gone, the app re-checks it at once.
- **Limits.** Set per license in Admin → Licenses on the server: requests and tokens per day,
  requests per minute, requests running at once, output tokens per request, plus a monthly
  spending cap across all licenses and a kill switch. A single license can have the agent
  turned off. The app shows the server's message when a limit is reached.
- **Documents.** The agent also works on Word-style documents: a .txt, .docx, .odt, .rtf, .md or
  .doc open in the document editor, and Word / OpenDocument / RTF files in the opened folder. It
  reads a document as text, one line per paragraph, with its headings and list items noted
  (`src/core/agent/doc-text.ts`). Its edits change only the words that differ, inside the
  document, so formatting around them is kept and each is one undo step; a full rewrite is
  written in Markdown and becomes headings, lists, bold and tables. A closed Word file it changes
  is opened in a tab first (saved like any other edit), and `write_file` to a new .docx / .odt /
  .rtf creates a real file of that format.
- **AI pictures (photo editor).** The ✨ **AI edit** button in the photo editor's toolbar changes
  the picture from a description ("make it a sunset", "remove the person on the left") or makes a
  new one, with OpenUncensored's image models (edit models such as Qwen Image Edit and Seedream,
  image-to-image models with a *Change* strength, and generate models for new pictures). The
  picture, with any text or drawings on it, is sent scaled to at most 1536 px through the license
  server (`/api/agent/image`), which checks the license and a daily picture allowance. The result
  is previewed (hold *Before* to compare) and **Apply** puts it on the canvas as one undoable
  step, at the picture's own size unless that option is turned off (`src/ui/image/AiImagePanel.tsx`).
  In **Pro Photo** the same panel opens from the ✦ button, **Filter ▸ AI Edit** or **Layer ▸ New
  Layer from AI Edit**: it sends the whole picture or only the active layer, and the result is
  added as a new layer above the active one, named after the description, so the original stays
  untouched (a picture larger than the canvas is scaled to fit and centred).
- **Chat and Agent modes.** Both see the opened folder: each request carries a two-level map of
  its files, and the model can list, read and search them. Agent mode also changes files (each
  change reviewed); Chat mode only looks, and points to Agent mode when asked for changes.
- **Attachments.** The 📎 button adds the file on screen, a file of the opened folder (searchable
  list) or files from the computer (text, Word / OpenDocument / RTF documents, pictures); pasting a
  screenshot or dropping files on the message box works too. Files go into the message as text;
  pictures go as images to models marked *sees images* (the panel warns before sending pictures to
  one that can't). Pictures are scaled to at most 1568 px, and only the newest 4 are resent with
  later turns (`src/ui/agent/attachments.ts`).
- **Context ring.** Beside the usage meter, a ring shows how much of the model's context window
  the conversation takes (instructions, files read, history and what is about to be sent),
  corrected by the model's own token counts as answers come in. When it fills, the oldest turns
  are left out.
- **Token use.** The chat API is stateless, so every request carries the conversation. The
  panel keeps that cheap (`compactHistory`/`trimHistory` in `src/core/agent/context.ts`):
  the instructions are built once per turn, and the cursor line travels with the message, so
  every request starts with the same text and providers can serve it from their prompt cache.
  Cached prompt tokens are shown on each answer and counted at a tenth by the license server.
  Once a turn is over, what tools returned and the text of applied edits become one-line notes
  (the agent reads a file again if it needs it). Reading the same unchanged file twice in a
  turn answers with a note. When the context fills, the oldest turns are dropped with a 25%
  margin, so the start of the prompt stays put for a while.
- **Answer length.** The panel asks for the license server's per-request output limit
  (`maxOutputTokens`, default 32,768, up to 131,072), but at most a quarter of the model's
  context. If a provider refuses that, it asks again for 8,192. Only tokens actually written
  are paid for.
- **Earlier sessions.** Sessions are saved on this computer (IndexedDB, newest 100). The history
  button lists them with search; open one to read it and carry on, or delete it.
- **Usage meter.** Under the model list: today's requests and tokens against the license's
  daily limits, a bar that turns amber at 80% and red when used up, and when it resets. It
  updates while an answer streams (estimated) and with the server's figure after each request.
- **Stuck models.** Some models degenerate into repeating one character or line. The main
  process watches the streamed answer, thinking and tool arguments (`RepetitionDetector`),
  stops the request as soon as the end of the text is one unit repeated over 1,200+ characters
  (which also stops it, and its token use, on the server), and the panel retries once with a
  repetition penalty. A second loop is reported with a suggestion to pick another model.
- **Network.** Agent requests go through their own in-memory Electron session that can reach
  only the license server. The app also checks and caps requests itself (128K output tokens, 3
  running and 40 a minute, 50 tool steps per turn), so a runaway loop stops before the server
  has to refuse it. `FILE_EDITOR_LICENSE_API` points a dev build at a local server, as for
  activation.
- **What the agent can do.** List, read and search the opened folder (dependency folders such as
  `node_modules` are skipped), edit files by exact string replacement, and create files. Each
  change is shown as a diff to **Apply** or **Reject** (or applied straight away with *Apply
  changes without asking*). A file open in a code tab is changed in the tab (one undo step, saved
  as usual); other files are written in place.
- **Permissions** (shield button under the message box, `src/core/agent/permissions.ts`). Three
  more capabilities, each *Off*, *Ask every time* (default), *Ask once per session* or *Allowed
  without asking*; a tool that is off isn't offered to the model at all, and the instructions
  say what it may and may not do. Asking shows a card with the exact file, command or address,
  and Allow / Deny; a denial goes back to the model as such.
  - *Delete and rename files*: `delete_file` (to the recycle bin / Trash in the desktop app),
    `rename_file` (rename, or move a file; open tabs follow). Agent mode only.
  - *Run commands and tests*: `run_command` runs a shell command in a folder opened in the desktop
    app (`electron/agent-actions.ts`): the user's shell (cmd.exe on Windows), the folder's id and
    a relative directory only (checked to stay inside it), stdin closed, `CI=1`, a time limit
    (default 120 s, at most 900), output streamed into the chat and capped (start and end kept),
    and Stop kills the whole process tree. Agent mode only.
  - *Go online*: `web_search` (DuckDuckGo's HTML results) and `fetch_url` (a page as text, with
    its links, read on in parts). Addresses on this computer or the local network are refused,
    checked on the address actually connected to and on every redirect. Chat mode too.

Publish `SHA256SUMS` next to the downloads so users can verify them:

```bash
cd release && sha256sum *.exe *.dmg > SHA256SUMS
```

The app icon is `build/icon.png` (1024×1024); electron-builder generates the `.ico`/`.icns` from it.

## Desktop updates

Installed copies update themselves from this repository's **GitHub Releases**
(`build.publish` in `package.json` → `brett96/File-Editor`).

The app downloads updates without signing in, so the releases must be public. GitHub gives a
private repository private releases, so either make this repository public or point
`build.publish` at a separate public repository used only for releases. In the second case,
give the workflow a personal access token secret with write access to that repository and use
it as `GH_TOKEN`; the built-in `GITHUB_TOKEN` can't publish to another repository.

**Shipping an update**

1. Bump `"version"` in `package.json` (e.g. `0.1.0` → `0.2.0`), commit and push.
2. Tag that commit and push the tag (a normal push doesn't send tags):
   `git tag v0.2.0` then `git push origin v0.2.0`.
3. `.github/workflows/release.yml` creates a draft release, runs the tests, builds the Windows
   and macOS installers, signs them (if the secrets below are set) and uploads them with
   `latest.yml` / `latest-mac.yml` — the files the app reads to learn about new versions.
   The draft is published only when both platforms succeed. If a build fails, fix it and
   re-run the workflow; it reuses the draft. A version that is already published can't be
   rebuilt, so bump the version instead.

Without a Mac signing certificate the macOS app is only ad-hoc signed. It runs, but users must
right-click → Open the first time, and macOS can't auto-update it. Auto-update on macOS needs a
Developer ID certificate.

**What happens on users' machines** (`electron/main.ts` → `startAutoUpdates`)

- At launch and every 4 hours the app asks GitHub for `latest.yml`. If its version is newer,
  the update downloads in the background (Windows: a differential download using the
  `.blockmap`, so usually only the changed parts).
- The download is checked against the SHA-512 in `latest.yml`; on Windows the new installer's
  code signature must also match the publisher of the installed app, otherwise it is refused.
- While it downloads, a banner shows the progress (it can be hidden; the download carries on).
- When it is ready, a banner offers **Restart now** (asks first if there are unsaved changes).
  **Later** installs it silently the next time the app is closed.
- **Help → Check for Updates…** checks right away and reports every outcome: "checking",
  download progress, "you're up to date", or the error with a **Retry** button. Background
  checks stay quiet unless there is something to download.
- Everything the updater does is logged to `<userData>/logs/updater.log`
  (Windows: `%APPDATA%\File Editor\logs\updater.log`); **Help → Show Update Log** opens its folder.
- Versions up to and including **0.1.2 never checked for updates** (the updater failed to load
  in packaged builds, silently). Anyone on those versions must install the first fixed version
  by hand; from then on updates are automatic.

**Requirements**

- The repository (or at least its releases) must be **public**; a private repo would need a
  token embedded in the app, which is not safe to ship.
- **macOS only installs updates for signed and notarized apps.** Without the Apple secrets the
  Mac build is published but cannot auto-update.
- Unsigned Windows builds still update, but SmartScreen warns on the first install.
- Repository secrets for signing: `WIN_CSC_LINK` (base64 `.pfx`), `WIN_CSC_KEY_PASSWORD`,
  `MAC_CSC_LINK` (base64 `.p12`), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.

## Format support and limitations

- **Folders and the web preview** (`src/platform/folders.ts`, `src/core/web/`, `src/ui/workspace/`,
  `src/ui/code/`): Chrome and Edge open a folder with write access (File System Access API);
  other browsers get a read-only copy of its files, so Save downloads. One folder is open at a
  time; its tree is not watched, so press Refresh after changing files elsewhere. The preview
  bundles a page with the files it references into one sandboxed document
  (`core/web/bundle.ts`); it never goes online, so CDN scripts, web fonts and `fetch()` calls
  are not loaded, and it does not run build tools: TypeScript, JSX, Sass and package imports
  (`import React from 'react'`) are listed under "not loaded" instead. Modules that import each
  other in a circle are reported too. Syntax highlighting uses CodeMirror's language pack
  (MIT), each grammar loaded on first use.
- **UiPath / Windows Workflow `.xaml`** (`src/core/workflow/`, designer `src/ui/workflow/`): a
  `.xaml` whose root is a workflow `Activity` opens in a Studio-like designer (other XAML, such
  as WPF windows, stays in the code editor). **Designer | XAML** switches between the designer
  and the text, which are the same document: saving, Undo / Redo, the coding agent and Git all
  work on it. The designer shows the workflow as nested activity cards (Sequence, If, While /
  Do While, For Each / For Each Row, Try Catch with its catches and Finally, scopes such as
  Open Browser and Excel Application Scope, and any other activity with its bodies), with a
  one-line summary (Assign's `to = value`, conditions, selectors, file paths) and annotations.
  - Activities panel: about 25 common activities (workflow, control flow, error handling, UI
    automation, CSV / Excel, logging); click to add after the selected activity (or inside a
    selected Sequence, or into an empty branch chosen with its +), or drag into place.
  - Activities can be dragged to another place, moved up / down, duplicated (Ctrl+D, without
    Studio's view-state ids) and deleted (Del). Putting a second activity where only one fits
    (If.Then, a loop's body) wraps both in a Sequence, as Studio does.
  - Properties: DisplayName, the activity's attributes, argument properties (Assign's To and
    Value, Get Text's Value…), conditions written as VB expression elements, the target's
    selector and settings, and the annotation.
  - Variables (in scope of the selection, with their scope; added to the nearest Sequence),
    Arguments (direction and type) and Imports panels. Types include String, Int32, Boolean,
    DataTable, DataRow, List and Dictionary, or any typed XAML type.
  - The XAML DOM is the model: whatever the designer doesn't show (view state, hint sizes,
    selector settings, assembly references, activities from other packages) is kept, and an
    unchanged file is written back byte for byte (line endings, `&#xA;` in multi-line
    selectors). New prefixes an activity needs (`ui:`, `s:`, `sd:`…) are declared on the root.
  - Not covered: Flowchart and State Machine layouts are shown as their activities, not as a
    diagram; expressions aren't checked or completed; packages aren't managed (an activity
    from a package the project doesn't reference will fail in Studio). New ▸ Blank workflow
    starts a Main.xaml.
- **Spreadsheets** (`src/core/sheet/`, editor `src/ui/sheet/`): the editor is
  [Univer](https://github.com/dream-num/univer) (Apache-2.0), loaded only when a spreadsheet is
  opened (≈6 MB); `.xlsx` is read and written with ExcelJS (MIT) and CSV/TSV with Papa Parse
  (MIT). Kept in `.xlsx`: all sheets (order, names, hidden, tab colour), values, formulas with
  their results, fonts, fills, borders, alignment/wrap/rotation, number formats, merged cells,
  column widths, row heights, hidden rows/columns, frozen panes, zoom and gridlines. Not kept
  (the app lists what a file uses when it opens): charts, pictures, comments, conditional
  formatting, data validation, pivot tables, named ranges, mixed formatting inside one cell and
  macros (`.xlsm` is saved as `.xlsx`). Legacy `.xls` and `.ods` are not supported yet.
  CSV/TSV keep one sheet's values as displayed (UTF-8 with BOM, so Excel shows accents);
  reading one detects the encoding and delimiter, turns plain numbers into numbers and keeps
  codes such as `00501` and values starting with `=` as text. Printing a spreadsheet prints
  the active sheet as a simple table.
- **DOCX** is the highest-fidelity editable format. Layout tables keep their column widths,
  cell borders, shading and row heights, and paragraphs keep their spacing, line height and
  indents. Footnotes, comments and tracked-change history are not imported yet.
- **Headers and footers** (DOCX): the default header and footer are imported, edited (double-click
  the top or bottom margin, or the Header & footer button) and saved back to DOCX, HTML/print and
  PDF. Pictures and shape groups placed in them (background bands, logos, panels) keep their place
  on the page; shape groups are turned into a single picture when the file is opened, so they
  can be moved but not reshaped. Custom-drawn shapes (freeform icons) are not drawn. The editor
  shows the page as one continuous sheet, so the header appears once at the top and the footer
  once at the bottom; printing and PDF repeat them on every page. Different first-page and
  odd/even headers are not supported (the default one is used). ODT and RTF exports leave
  headers and footers out.
- **Drawing (Draw button):** pen, highlighter and eraser. Each group of strokes becomes a floating
  picture anchored to the paragraph it was drawn over, so it moves with that text; drag it to
  reposition it. DOCX keeps drawings floating. ODT, RTF and PDF exports place them inline at the
  start of their paragraph.
- **Legacy .doc** (Word 97–2003): text, paragraphs, tables and links are imported; most character
  formatting is not. Saving as `.doc` writes Word-compatible RTF content, which Word opens normally.
  Password-protected `.doc` files are not supported yet (re-save them as .docx in Word).
- **PDF editing** works on top of the page: edited existing text is covered and retyped in a
  standard font (Helvetica, Times or Courier) that closely matches the original. The original
  glyphs stay in the file underneath, so **white-out and text editing are not redaction**.
  Standard PDF fonts cover Western European characters only.
- **PDF to DOCX/ODT/…** rebuilds paragraphs from the page text; images and complex layouts are
  not carried over. **DOCX to PDF** typesets with the embedded Roboto font.
- **Passwords:** "unlocking" always means decrypting with the correct password. There is no
  password removal or recovery for files whose password you don't know.
- Spreadsheets and presentations (.xlsx, .pptx) are not supported.
- **Photos:** HEIC can be opened but not written (there is no royalty-free HEIC encoder); save
  as JPEG, WebP or AVIF instead. Animated GIF/WebP/APNG open as their first frame in the photo
  editor. Multi-page TIFFs open their largest page. Camera RAW files (CR2, NEF, ARW, DNG) are not
  supported yet. Saved copies never carry camera metadata such as GPS location.
- **Video:** editing and conversion use the browser's own hardware encoders (WebCodecs), so the
  codec list in Save as depends on the browser — Chrome, Edge and the desktop app offer H.264,
  HEVC (where the OS has it), VP9, AV1 and AAC; Firefox and Safari offer fewer. Legacy formats
  (AVI, WMV, FLV, MPEG, 3GP, OGV) go through ffmpeg.wasm, which is slower and limited to files
  of about 1.5 GB in the browser. Colour changes and text overlays re-encode every frame;
  trims and container changes without visual edits are copied without re-encoding where
  possible. Multi-clip editing and audio mixing are in Studio (desktop app); there is no speed
  change yet.
- **Saving in place, auto-save and recent files:**
  - *Desktop:* every opened file can be written back in place. Auto-save writes to the opened
    file (or to the project or file chosen at the first Save); new and converted files are
    auto-saved once they have been saved somewhere. Recent files (12) are kept in the app's
    data folder, are also handed to the OS (Windows jump list, macOS Dock), and paths never
    reach the web page — it only sees a name and an opaque id.
  - *Web:* Chrome and Edge (File System Access API) save in place, auto-save and remember
    recent files (the file handles are kept in this browser's IndexedDB; reopening one asks
    for permission once per session). Files dropped onto the window are saved in place too.
    Firefox and Safari can't write to files a page opened, so Save downloads a copy and auto-save
    and Recent are not offered there.
  - *Video and audio* (Quick edit) are saved in place with **Save** but not auto-saved,
    because saving re-encodes the whole file. On the web, a video up to 1 GB is copied into
    memory when opened so it can be overwritten safely; larger ones are saved with Save as.
  - Layered pro photos auto-save when they are `.psd` (or a single layer); flattening layers into
    a JPEG/PNG always needs Save as. Formats that can't be written (HEIC) need Save as.
- **Desktop-only workspaces:** Pro Photo and Studio are offered only when the app runs inside
  the desktop shell (the status bar shows **Quick edit | Pro** for photos and **Quick edit |
  Studio** for video/audio). Their code is split into separate chunks that the web build never
  loads, and opening a `.psd` on the web explains that it needs the desktop app.
- **Vector Studio** (`src/core/vector/`, `src/ui/vector/`): see *Vector Studio* in
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Path booleans and curve fitting use Paper.js headless;
  `.ai` files are read through pdf.js (PDF-compatible Illustrator files only).
- **Pro Photo** (`src/core/pro-image/`, `src/ui/pro-image/`): PSD files are read and written with
  ag-psd (MIT). Pixel layers, masks, blend modes, opacity, visibility and Curves / Levels /
  Hue-Saturation / Color Balance / Black & White / Exposure / Brightness-Contrast / Vibrance /
  Invert / Threshold / Posterize / Photo Filter adjustment layers round-trip; text, shape and fill
  layers are saved as pixels. When a file opens, the app lists what it could not keep editable:
  layer groups (their layers are listed individually), text layers (kept as pixels), layer
  styles such as shadows and strokes, and other adjustment-layer types.
- **Studio** (`src/core/studio/`, `src/ui/studio/`): the preview and the export share one
  compositor (Canvas 2D) and one mix graph (Web Audio), so what you hear and see is what is
  exported. Export renders every frame and decodes video at exact frame times through
  Mediabunny/WebCodecs; the sound is mixed offline, normalized to the loudness target (ITU-R
  BS.1770 / EBU R128 gated measurement) and peak-limited with a look-ahead limiter. Waveform
  edits are applied to a copy of the clip's sound (the original file is not changed). Studio
  projects are saved as `.fstudio` files (Save, or Save as ▸ Studio project): a zip holding the
  timeline, effects and mix plus a copy of every media file the timeline uses, so a project can
  be moved to another computer; it reopens with the timeline intact. Media
  the browser engine can't decode (e.g. some AVI/WMV) must be opened on its own first, which
  converts it, and then added. GIF and the ffmpeg-only formats are not Studio export targets.

### Third-party codecs and licences

| Component | Used for | Licence |
|---|---|---|
| Mediabunny (+ MP3/AAC/FLAC encoder add-ons) | Video/audio demux, edit, encode via WebCodecs | MPL-2.0 |
| ag-psd | Photoshop (.psd) read/write in Pro Photo (desktop) | MIT |
| Paper.js | Path booleans, curve fitting and cutting in Vector Studio (desktop) | MIT |
| opentype.js | Glyph outlines for text → paths in Vector Studio (desktop) | MIT |
| ffmpeg.wasm core | Legacy video/audio formats only, loaded on first use | **GPL-2.0-or-later** (includes x264) |
| @jsquash/avif, @jsquash/jxl | AVIF and JPEG XL encode/decode | Apache-2.0 |
| heic-to (libheif) | HEIC/HEIF decode | LGPL-3.0 (loaded as a separate module) |
| utif2, gifenc | TIFF and GIF | MIT |

Distributing the desktop installer or a public site that serves `ffmpeg-core.wasm` means
distributing GPL software: publish this repository's source (or the ffmpeg core's corresponding
source) alongside it. The build ships `ffmpeg/NOTICE.txt` next to the core (generated by
`scripts/copy-runtime-assets.mjs`) naming the licence and the source location; once the
repository is public, put its URL in that notice. If that is not acceptable, delete `public/ffmpeg/` and the
`copy-runtime-assets` step — the app keeps working, and only the legacy formats above become
unavailable (the Save as dialog reports it).
