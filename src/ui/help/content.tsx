/**
 * The user guide's text. Each section is one page; `group` builds the table of contents.
 * Keep names of buttons and menus exactly as they appear in the app (see the `Ui` tag).
 */
import type { ReactNode } from 'react';
import { Defs, DiamondLegend, Go, K, Keys, Note, Shortcuts, SignalFlow, Steps, StudioMap, Tip, Ui, Warn } from './bits';

export interface GuideSection {
  id: string;
  group: string;
  title: string;
  /** only in the desktop app */
  desktop?: boolean;
  /** extra words people may search for */
  keywords?: string;
  body: ReactNode;
}

export const SECTIONS: GuideSection[] = [
  // ───────────────────────────── Getting started ─────────────────────────────
  {
    id: 'welcome',
    group: 'Getting started',
    title: 'Welcome',
    keywords: 'overview introduction privacy web desktop',
    body: (
      <>
        <p>
          Editor opens, edits, converts and password-protects documents, PDFs, spreadsheets, photos, video and audio. Everything happens on
          your own device: files are never uploaded, and the app works offline.
        </p>
        <Defs
          rows={[
            [<>Documents</>, <>Word (.docx, .doc), OpenDocument, Rich Text, Markdown, HTML, CSS, JavaScript and plain text. See <Go to="documents">Documents</Go>.</>],
            [<>PDF</>, <>Edit existing text, add text, images, links, shapes and signatures; insert, reorder, rotate and delete pages. See <Go to="pdf">PDF editing</Go>.</>],
            [<>Spreadsheets</>, <>Excel (.xlsx), CSV and TSV with 400+ formula functions. See <Go to="spreadsheets">Spreadsheets</Go>.</>],
            [<>Presentations</>, <>PowerPoint (.pptx), including Google Slides decks downloaded as PowerPoint: slides, text, shapes, pictures, tables, themes, transitions and a slide show. See <Go to="slides">Presentations</Go>.</>],
            [<>Databases</>, <>SQLite and LiteDB (.sqlite, .db, …): browse tables, edit rows and run SQL. See <Go to="databases">Databases</Go>.</>],
            [<>Photos</>, <>Quick edits for any photo; a layered Photoshop-style editor in the desktop app. See <Go to="photo-quick">Photos</Go> and <Go to="photo-pro">Pro Photo</Go>.</>],
            [<>Video &amp; audio</>, <>Quick trims and conversions; in the desktop app, a multi-track video editor with a mixing console (Studio) and a sound workshop with multitrack mixing, DJ decks and beats (Audio Pro). See <Go to="video-quick">Video &amp; audio</Go>, <Go to="studio">Studio</Go> and <Go to="audio-pro">Audio Pro</Go>.</>],
          ]}
        />
        <h3>Web version and desktop app</h3>
        <p>
          The web version and the desktop app (Windows and macOS) share the same editors. The desktop app adds three professional workspaces,{' '}
          <Go to="photo-pro">Pro Photo</Go>, <Go to="studio">Studio</Go> and <Go to="audio-pro">Audio Pro</Go>, plus opening files from Explorer/Finder, a native menu and automatic
          updates. On the web home screen, <Ui>Download for Windows</Ui> / <Ui>Download for Mac</Ui> fetches the latest production installer (and asks
          which architecture when more than one is available). Licenses are sold at{' '}
          <a href="https://license.bretttomita.com" target="_blank" rel="noopener noreferrer">license.bretttomita.com</a>. Sections that only apply to
          the desktop app are marked <span className="hg-badge">Desktop app</span>.
        </p>
        <Tip>
          Press <Keys k="F1" /> at any time to open this guide, or use <Ui>Help ▸ User Guide</Ui>. Use the search box at the top left to find a topic.
        </Tip>
      </>
    ),
  },
  {
    id: 'files',
    group: 'Getting started',
    title: 'Opening files, tabs and recent files',
    keywords: 'open new blank tab tabs close home recent drag drop format switch convert',
    body: (
      <>
        <h3>Start something new</h3>
        <p>
          <Ui>New</Ui> (or the <Ui>+</Ui> at the end of the tab bar) starts a blank Word document. To make a different kind of file, click the
          format name at the bottom-left of the window (for example <Ui>Word document</Ui>) and pick another: a spreadsheet (Excel, CSV, TSV),
          plain text, HTML, CSS, JavaScript, Markdown, PDF or a blank picture canvas. The content is converted for you; tables become sheets
          and a sheet becomes a table.
        </p>
        <h3>Open a file</h3>
        <ul>
          <li><Ui>Open</Ui> (<Keys k="Ctrl+O" />) and choose a file.</li>
          <li>Drag a file from your desktop or folder onto the window.</li>
          <li>Desktop app: double-click a file in Explorer/Finder, or use <Ui>Open with ▸ Editor</Ui>.</li>
          <li>
            <Ui>Recent</Ui> lists the files you used last; click one to reopen it, or the <Ui>×</Ui> beside it to remove it from the list. The desktop
            app also has <Ui>File ▸ Open Recent</Ui>, and the home screen shows them too.
          </li>
        </ul>
        <h3>Tabs</h3>
        <p>
          Every file opens in its own tab, so you can work on several at once. A dot on a tab means it has unsaved changes. Click{' '}
          <Ui>Editor</Ui> at the top left to go back to the home screen; your files stay open.
        </p>
        <Shortcuts
          rows={[
            ['Ctrl+Tab / Ctrl+PageDown', 'Next tab (desktop app)'],
            ['Ctrl+Shift+Tab / Ctrl+PageUp', 'Previous tab (desktop app)'],
            ['Ctrl+W', 'Close the tab (desktop app; in a browser Ctrl+W closes the browser tab)'],
          ]}
        />
        <p>You can also close a tab with its <Ui>×</Ui> or a middle-click.</p>
        <Note>On a Mac, use <K>⌘ Cmd</K> wherever this guide says <K>Ctrl</K>.</Note>
      </>
    ),
  },
  {
    id: 'folders',
    group: 'Getting started',
    title: 'Folders, code and the web preview',
    keywords: 'folder directory repository project explorer file tree code syntax highlighting typescript python json preview html css javascript web page module import',
    body: (
      <>
        <h3>Open a folder</h3>
        <p>
          <Ui>Open ▸ Open folder</Ui> (<Keys k="Ctrl+Shift+O" />) opens a whole folder, for example a website or a code repository. Its files appear
          in a list on the left; click a folder to look inside, and a file to open it in a tab. A file that is already open is brought to the
          front instead of being opened twice. Everything Editor can open works from the list: documents, spreadsheets, photos, video and code.
        </p>
        <ul>
          <li>The buttons above the list make a <Ui>New file</Ui> or <Ui>New folder</Ui> (inside the folder you clicked last), <Ui>Refresh</Ui> the list, collapse it, and close the folder. Open files stay open.</li>
          <li>Point at a file or folder for <Ui>Rename</Ui> (<K>F2</K>) and <Ui>Delete</Ui>. The desktop app moves deleted files to the recycle bin / Trash; a browser deletes them for good, after asking.</li>
          <li>Dependency and build folders (<Ui>node_modules</Ui>, <Ui>.git</Ui>, <Ui>dist</Ui>…) are shown dimmed.</li>
          <li>The panel button beside <Ui>Open</Ui> hides and shows the list. On a phone it slides over the editor and closes when you pick a file.</li>
        </ul>
        <Note>
          Chrome and Edge can save changes straight back into the folder (the browser asks once). Other browsers open a folder read-only: files
          can be edited, and saving downloads a copy. The desktop app always saves in place.
        </Note>
        <h3>Code files</h3>
        <p>
          Source and configuration files open in the code editor with syntax highlighting: TypeScript, Python, JSON, YAML, Go, Rust, Java, C and
          C++, C#, PHP, Ruby, SQL, shell scripts, Dockerfiles and many more. They are saved exactly as text, under their own extension. The
          language is shown at the top of the editor and in the status bar.
        </p>
        <h3>Preview a web page with its whole project</h3>
        <p>
          In an HTML, CSS or JavaScript file, <Ui>Preview</Ui> or <Ui>Split</Ui> shows the page running. When the file comes from an opened folder,
          the preview uses the folder's other files too: stylesheets (and what they import), scripts and JavaScript modules, images, fonts and
          media. Changes you have not saved yet are included, also those in other open tabs of the same folder.
        </p>
        <ul>
          <li>A stylesheet or script is previewed inside the page it belongs to (the nearest <Ui>index.html</Ui>); choose another with <Ui>Page</Ui>.</li>
          <li>Clicking a link to another page of the folder shows that page.</li>
          <li><Ui>Refresh</Ui> rebuilds the preview after files changed outside Editor.</li>
          <li>
            <Ui>not loaded</Ui> lists what the preview could not use: a file that is missing, an online address (the preview never goes online),
            a package import such as <Ui>react</Ui>, or a file that needs a build step first (TypeScript, JSX, Sass).
          </li>
        </ul>
        <Tip>
          Opened one page on its own? The desktop app still finds the files beside it. In a browser, open the page's folder instead so the
          preview can reach them.
        </Tip>
      </>
    ),
  },
  {
    id: 'git',
    group: 'Getting started',
    title: 'Git and GitHub',
    desktop: true,
    keywords: 'git github version control commit push pull fetch branch merge rebase stash tag worktree clone copy download zip publish create repository sign in login remote diff stage source control pull request private public organization',
    body: (
      <>
        <p>
          The desktop app works with Git repositories using the <strong>git installed on your computer</strong> (from git-scm.com, or Xcode’s
          command line tools on a Mac).
        </p>
        <h3>Where to find it</h3>
        <ul>
          <li>In an opened folder, switch the list on the left from <Ui>Files</Ui> to <Ui>Git</Ui>.</li>
          <li>In a file opened on its own, click the <Ui>Git</Ui> button (it shows the branch) at the bottom left of the status bar.</li>
          <li>
            To get a repository, use <Ui>Open ▸ Clone or download repository…</Ui>, or <Ui>Initialize repository</Ui> in a folder that isn’t
            one yet. To put a folder on GitHub, use <Ui>Open ▸ Publish folder to GitHub…</Ui>.
          </li>
        </ul>
        <h3>Changes and commits</h3>
        <ul>
          <li>Changed files are listed under <Ui>Changes</Ui>; files ready to commit under <Ui>Staged changes</Ui>. Click a file to see what changed, double-click to open it.</li>
          <li>Point at a file for <Ui>+</Ui> (stage), <Ui>−</Ui> (unstage) and <Ui>Discard</Ui>. The buttons on a section’s title do the same for all its files.</li>
          <li>Write a message and press <Ui>Commit</Ui> (<Keys k="Ctrl+Enter" />). With nothing staged it offers to commit every change. The arrow next to it has <Ui>Commit & push</Ui> and <Ui>Amend last commit</Ui>.</li>
          <li>The arrows at the top show commits to pull and to push; click them to sync. A branch that isn’t on the remote yet shows <Ui>Publish</Ui>.</li>
          <li>If a merge, rebase or cherry-pick stops on a conflict, edit the files, stage them, then press <Ui>Continue</Ui> (or <Ui>Abort</Ui>).</li>
        </ul>
        <h3>The ⋯ menu</h3>
        <Defs
          rows={[
            [<Ui>Pull, Push, Fetch</Ui>, <>Including pull with rebase, force push (with lease) and fetch all & prune.</>],
            [<Ui>Branches…</Ui>, <>Switch, create, rename and delete branches (also on the remote), merge one into the current branch, or rebase onto it. The branch name at the top is a quick switcher.</>],
            [<Ui>History…</Ui>, <>Recent commits with their files and changes. Check one out, start a branch or tag there, cherry-pick, revert or reset to it.</>],
            [<Ui>Stashes…</Ui>, <>Put changes aside and bring them back (apply, pop, to a new branch), or drop them.</>],
            [<Ui>Tags…, Remotes…</Ui>, <>Create, push and delete tags; add, rename, re-point and remove remotes.</>],
            [<Ui>Worktrees…</Ui>, <>A second folder with another branch checked out, sharing the same repository. Add, open and remove them.</>],
            [<Ui>Run git command…</Ui>, <>Anything else: type the command (without a shell) and confirm it. <Ui>Output</Ui> lists what ran and what git said.</>],
            [<Ui>Your name & email…</Ui>, <>The author recorded on your commits.</>],
          ]}
        />
        <h3>Clone, copy or download from a link</h3>
        <p>
          <Ui>Open ▸ Clone or download repository…</Ui> (also in the Git panel’s <Ui>⋯</Ui> menu) takes any link to a repository: a GitHub page
          (<code>github.com/owner/repo</code>, or just <code>owner/repo</code>), a link to a branch or a folder in it (
          <code>…/tree/main/docs</code>), a commit or release, a GitLab or Bitbucket page, an SSH address (<code>git@github.com:owner/repo.git</code>)
          or a whole <code>git clone …</code> command. Then pick what you want:
        </p>
        <Defs
          rows={[
            [<Ui>Clone</Ui>, <>A Git repository with its history, ready to commit, pull and push. <Ui>Latest commit only</Ui> makes a quick, shallow clone of a large repository.</>],
            [
              <Ui>Copy files</Ui>,
              <>
                Just the files, without history. From a link to a folder, it can copy only that folder. For GitHub repositories this works even without
                git installed. <Ui>Start a new Git repository with the files</Ui> makes the copy your own repository (like a template).
              </>,
            ],
            [<Ui>Download .zip</Ui>, <>Saves a GitHub repository as a zip archive.</>],
          ]}
        />
        <p>
          A branch, tag or commit in the link is used automatically; type another under <Ui>Branch, tag or commit</Ui>. You choose where the
          folder goes, and it opens when it’s ready. Private repositories need you to be signed in to GitHub (or git’s own sign-in for other hosts).
        </p>
        <h3>Sign in with GitHub</h3>
        <p>
          <Ui>⋯ ▸ GitHub account…</Ui> (or any GitHub dialog) has <Ui>Sign in with GitHub</Ui>: your browser opens github.com with a short code
          already on your clipboard; paste it, approve Editor, and you’re signed in. You can instead paste a personal access token. Signed in, you
          can see and clone your repositories (yours and your organizations’), push and pull without typing a password, create repositories, and
          open the repository or a pull request for the current branch in your browser. Without signing in, git uses your usual sign-in (Git
          Credential Manager or SSH keys). <Ui>Sign out</Ui> removes the sign-in from this computer.
        </p>
        <h3>Create a repository on GitHub from a folder</h3>
        <p>
          In the <Ui>GitHub</Ui> tab of the Git window (<Ui>⋯ ▸ Publish to GitHub…</Ui>, or <Ui>Publish to GitHub…</Ui> in a folder that isn’t a
          repository yet), or with <Ui>Open ▸ Publish folder to GitHub…</Ui> for any folder: choose the owner (you or one of your organizations), a
          name, an optional description and <Ui>Private</Ui> or <Ui>Public</Ui>, then <Ui>Create and upload</Ui>.
        </p>
        <ul>
          <li>A folder that isn’t a Git repository becomes one, and everything in it except what its <code>.gitignore</code> lists is committed and uploaded. An empty folder gets a README.</li>
          <li>A repository that already has commits uploads its current branch; changes you haven’t committed stay on your computer.</li>
          <li>If you haven’t set a name and email for commits, the first commit uses your GitHub name and GitHub’s private no-reply email.</li>
          <li>The new repository becomes the <code>origin</code> remote (or <code>github</code>, if <code>origin</code> is already taken).</li>
        </ul>
        <Note>
          Pushing, pulling, cloning and downloading talk to the remote you chose; nothing else leaves your computer. The GitHub sign-in is
          encrypted with your system’s keychain and only sent to github.com.
        </Note>
      </>
    ),
  },
  {
    id: 'agent',
    group: 'Getting started',
    title: 'Coding agent',
    desktop: true,
    keywords: 'ai agent assistant chat model llm openuncensored code fix refactor explain license copilot',
    body: (
      <>
        <p>
          The coding agent is an AI assistant that works beside the code editor and opened folders. It is part of <strong>licensed</strong> copies
          of the desktop app: enter your key under <Ui>Help ▸ License…</Ui>. Without a license the panel shows how to get one.
        </p>
        <h3>Open the agent</h3>
        <p>
          Click <Ui>Agent</Ui> in the top bar, or use <Ui>View ▸ Coding Agent</Ui> (<Keys k="Ctrl+Shift+A" />). The panel opens on the right;
          drag its left edge to make it wider. Closing it keeps the conversation; <Ui>New session</Ui> (the pencil button) starts over.
        </p>
        <h3>Pick a model</h3>
        <p>
          The list under the title has every model the agent service offers, with the size of its context window (how much it can read at
          once). Point at a model for its price and what it is based on. Models whose names end in <Ui>thinking</Ui> reason before answering:
          slower, often better at hard problems. Your choice is remembered.
        </p>
        <h3>Agent and Chat</h3>
        <Defs
          rows={[
            [
              <Ui>Agent</Ui>,
              <>
                The agent looks through the opened folder (or the one open file), reads what it needs and changes files. Each change appears as
                a diff: <Ui>Apply</Ui> or <Ui>Reject</Ui> it. Tick <Ui>Apply changes without asking</Ui> to skip the review.
              </>,
            ],
            [<Ui>Chat</Ui>, <>Ask questions. It can read the opened folder's files but doesn't change them: switch to Agent for changes. Ask about the file on screen, or select lines first to ask about just those. <Ui>Insert</Ui> on a code block puts it in the editor (replacing the selection).</>],
          ]}
        />
        <ul>
          <li>A change to a file that is open in a tab is made in the tab: <Keys k="Ctrl+Z" /> undoes it, and it is saved like any other edit.</li>
          <li>Changes to other files of the folder are written to the file. New files (and their folders) are created as needed.</li>
          <li>
            The shield button sets what else it may do: delete and rename files, run commands and tests in the opened folder, and search the web. Each can be
            off, ask every time, ask once per session, or be allowed without asking. <Ui>Stop</Ui> ends a turn (and a running command) at any time.
          </li>
          <li>
            A turn has no step limit: the agent keeps working until the task is done, you press <Ui>Stop</Ui>, or your usage runs out. If it is sent
            too many requests at once it waits and tries again by itself. If it repeats the same action over and over it pauses: send <Ui>continue</Ui>,
            or tell it what to do differently.
          </li>
          <li>
            It works on documents too: a text, Word, OpenDocument or Rich Text file open in a tab, or one in the opened folder. Its changes keep
            the formatting around them; a Word file it changes is opened in a tab first, so you review and save it as usual. Ask it to create
            a <Ui>.docx</Ui> and it makes a real Word file.
          </li>
          <li>Some models can't use tools. If one fails in Agent mode, switch to Chat or pick another model.</li>
          <li>
            The paperclip adds files to your message: the file on screen, a file of the folder, or files and pictures from your computer. You
            can also paste a screenshot or drop files on the message box. Pictures need a model marked <Ui>sees images</Ui>.
          </li>
          <li>The ring next to the usage meter shows how much of the model's memory (its context window) the conversation fills.</li>
          <li>The clock button lists earlier sessions, kept on this computer: open one to read it or carry on where you left off.</li>
          <li>
            In the photo editor, the <Ui>AI edit</Ui> button (✨) changes a picture from a description, or makes a new one, with an image
            model you pick. Check the result, then <Ui>Apply</Ui> it (<Keys k="Ctrl+Z" /> takes it back). Each license has a daily number of AI
            pictures; a picture that fails doesn't count. In Pro Photo the same AI edit (the ✦ button, <Ui>Filter ▸ AI Edit</Ui> or{' '}
            <Ui>Layer ▸ New Layer from AI Edit</Ui>) can send the whole picture or just the active layer, and adds the result as a new layer, so you
            can mask it, change its blend mode or hide it.
          </li>
        </ul>
        <Note>
          Everything else in Editor stays on your computer. The agent is the exception: your messages, and the files it reads, go through
          Editor’s license server to OpenUncensored so the model can answer. They aren’t stored. Each license has a daily allowance; when it
          runs out, the agent says so and is back the next day (midnight UTC).
        </Note>
      </>
    ),
  },
  {
    id: 'saving',
    group: 'Getting started',
    title: 'Saving, auto-save and converting',
    keywords: 'save in place save as convert download auto-save autosave format export',
    body: (
      <>
        <h3>Save</h3>
        <p>
          <Ui>Save</Ui> (<Keys k="Ctrl+S" />) writes your changes back into the file you opened, in the same format. Nothing asks where to
          save, just like in Word or Photoshop. A new file asks for a name and folder the first time.
        </p>
        <h3>Save as / Convert</h3>
        <p>
          <Ui>Save as / Convert</Ui> (<Keys k="Ctrl+Shift+S" />) saves a copy under a new name, or in another format: a Word file as PDF, a
          photo as WebP or PDF, a video as MP4 or MP3, a spreadsheet as CSV, and so on. The dialog only offers the formats that make sense for
          the file.
        </p>
        <h3>Auto-save</h3>
        <p>
          With <Ui>Auto-save on</Ui> (bottom right), every change is written to the file a moment after you stop typing or editing. The status bar
          then says <Ui>Auto-saved</Ui> and the time. Click the switch to turn it off, or use <Ui>File ▸ Auto Save</Ui> in the desktop app. If a file
          can't be auto-saved, the switch turns dashed and the status bar says why. The usual reasons:
        </p>
        <ul>
          <li><b>It has never been saved.</b> Save it once, and auto-save takes over from then on.</li>
          <li>
            <b>It's a video or audio file in Quick edit.</b> Saving re-encodes the whole file, which takes a while, so these files are saved only
            when you press <Ui>Save</Ui>.
          </li>
          <li><b>Its format can't be written</b> (for example HEIC photos). Use Save as to pick another format.</li>
          <li>
            <b>A layered Pro Photo picture that isn't a .psd.</b> Saving it as JPEG/PNG would flatten the layers, so save it as Photoshop (.psd) first.
          </li>
          <li><b>In a browser</b>, the browser may ask for permission to edit the file. Press <Ui>Save</Ui> once to allow it.</li>
        </ul>
        <h3>In a web browser</h3>
        <p>
          Chrome and Edge can save straight back into your files, auto-save and remember recent files. Firefox and Safari can't write to files a
          page opened, so there <Ui>Save</Ui> becomes <Ui>Download</Ui> and saves a copy to your Downloads folder. The desktop app always saves
          in place.
        </p>
      </>
    ),
  },
  {
    id: 'protect',
    group: 'Getting started',
    title: 'Passwords and protection',
    keywords: 'password encrypt protect lock unlock pdf permissions restrict docx xlsx',
    body: (
      <>
        <p>
          Password-protected Word, Excel and PDF files open normally: the app asks for the password. When you save, the password is kept unless you
          change it.
        </p>
        <Steps>
          <li>Click <Ui>Protect</Ui> in the top bar (it shows a shield when the file is protected).</li>
          <li>Tick <Ui>Protect with a password</Ui> and type the password twice.</li>
          <li>
            For a PDF, choose <Ui>Require password to open</Ui>, or <Ui>Restrict editing only</Ui> so anyone can open it but only you can lift the
            restrictions. Then untick what others may not do: printing, copying, editing or commenting.
          </li>
          <li>Save. Word and Excel files use Office's own AES-256 encryption, so Office asks for the same password.</li>
        </Steps>
        <Warn>There is no way to recover a forgotten password, and there is no password-removal tool for files you don't have the password for.</Warn>
      </>
    ),
  },

  // ───────────────────────────── Documents ─────────────────────────────
  {
    id: 'documents',
    group: 'Documents',
    title: 'Word-style documents',
    keywords: 'docx word text formatting styles heading font table image link page break margins header footer find replace draw format painter',
    body: (
      <>
        <p>
          Documents look and work like a word processor: the page is shown at its real size under a ribbon with five tabs, <Ui>Home</Ui>,{' '}
          <Ui>Insert</Ui>, <Ui>Draw</Ui>, <Ui>Design</Ui> and <Ui>Layout</Ui>.
        </p>
        <Defs
          rows={[
            [<>Home</>, <>Clipboard, fonts, text and paragraph formatting, lists, alignment, spacing, shading, borders and find &amp; replace.</>],
            [<>Insert</>, <><Ui>Table</Ui> (drag over the grid to pick its size), <Ui>Picture</Ui>, <Ui>Link</Ui>, <Ui>Page break</Ui>, <Ui>Horizontal line</Ui>, <Ui>Header &amp; footer</Ui>, <Ui>Date &amp; time</Ui>, <Ui>Symbol</Ui>, <Ui>Quote</Ui> and <Ui>Code block</Ui>.</>],
            [<>Design</>, <><Ui>Themes</Ui> set the fonts and heading colour of the whole document in one click; <Ui>Fonts</Ui>, <Ui>Heading font</Ui>, <Ui>Colours</Ui> and <Ui>Paragraph spacing</Ui> change one of those at a time. They format the text that is in the document, so every file format keeps them.</>],
            [<>Layout</>, <><Ui>Margins</Ui> (Normal, Narrow, Moderate, Wide or custom), <Ui>Orientation</Ui>, <Ui>Size</Ui>, indents, and space before / after the paragraph in points.</>],
            [<>Text formatting</>, <>Paragraph style (headings), font, size, <Ui>Grow/Shrink font</Ui>, bold, italic, underline, strikethrough, sub/superscript, text colour, highlight, <Ui>Change case</Ui>, <Ui>Clear formatting</Ui>.</>],
            [<>Format painter</>, <>Click inside formatted text, click the brush, then select other text to give it the same look.</>],
            [<>Paragraphs</>, <>Alignment, bulleted and numbered lists, indents, <Ui>Line and paragraph spacing</Ui>, <Ui>Sort</Ui> (A → Z or Z → A, for selected paragraphs or list items).</>],
            [<>Tables</>, <><Ui>Table</Ui> inserts one; with the cursor in a table, the same menu (or right-click) inserts or deletes rows and columns, merges or splits cells, toggles a header row and deletes the table. Click inside a cell to edit its text.</>],
            [<>Pictures</>, <><Ui>Insert image</Ui>, or drop an image onto the text. Select a picture to resize it by its corners or to <Ui>Edit image</Ui> (crop, rotate, adjust).</>],
            [<>Links</>, <><Ui>Link</Ui> (<Keys k="Ctrl+K" />): web address, e-mail or phone number.</>],
            [<>Page layout</>, <><Ui>Page setup</Ui>: paper size, orientation and margins. <Ui>Page break</Ui> (<Keys k="Ctrl+Enter" />) starts a new page.</>],
            [<>Header &amp; footer</>, <>Double-click the top or bottom margin, or use the <Ui>Header &amp; footer</Ui> button. They print on every page.</>],
            [<>Find &amp; replace</>, <><Keys k="Ctrl+F" />, with match case and whole-word options.</>],
            [<>Formatting marks</>, <><Keys k="Ctrl+Shift+8" /> shows paragraph marks and spaces.</>],
            [<>Draw</>, <>A pen, highlighter and eraser for drawing or signing over the page. Each group of strokes becomes a picture that moves with its paragraph.</>],
          ]}
        />
        <Tip>Plain text, Markdown, HTML, CSS and JavaScript open in a code editor with colouring. Switch the format at the bottom left to turn a text file into a formatted document, or the other way round.</Tip>
        <Note>Word files keep the most formatting. Footnotes, comments and tracked changes are not imported yet.</Note>
      </>
    ),
  },
  {
    id: 'pdf',
    group: 'Documents',
    title: 'PDF editing',
    keywords: 'pdf edit text add text sign signature white-out highlight link pages insert merge reorder rotate delete convert',
    body: (
      <>
        <p>Pick a tool in the toolbar, then click or drag on the page.</p>
        <Defs
          rows={[
            [<>Select / move</>, <>Select anything you added to move, resize or delete it (<K>Del</K>).</>],
            [<>Edit existing text</>, <>Click any line of the PDF and retype it. The app covers the old words and writes yours in a matching standard font, keeping bold and italic when it can detect them.</>],
            [<>Add text</>, <>Click where the text should go and type; set the font, size and colour in the toolbar.</>],
            [<>Insert image</>, <>Place a picture, logo or scanned signature.</>],
            [<>Draw / sign</>, <>Draw freehand; use it to sign.</>],
            [<>Highlight area · White-out</>, <>Drag a box to highlight, or to cover content in a solid colour.</>],
            [<>Add link area</>, <>Drag a box and enter a web address, e-mail or phone number.</>],
            [<>Rectangle · Ellipse · Line</>, <>Shapes with fill and line colours and line width.</>],
          ]}
        />
        <h3>Pages</h3>
        <p>
          The page list on the left shows every page; drag thumbnails to reorder them, or use <Ui>Move up</Ui>, <Ui>Move down</Ui>,{' '}
          <Ui>Duplicate</Ui>, <Ui>Rotate</Ui> and <Ui>Delete page</Ui>. The <Ui>Pages</Ui> menu inserts blank pages, or pages from another PDF,
          Word file or picture, which is how you merge files.
        </p>
        <h3>Turning a PDF into a Word document</h3>
        <p>
          Use the magic-wand button in the top bar (<Ui>Convert PDF to editable document</Ui>), or Save as ▸ Word. Paragraphs are rebuilt from the
          text; complex layouts and pictures are not carried over.
        </p>
        <Warn title="White-out is not redaction.">
          Covered or retyped text is still inside the PDF underneath. To remove sensitive text for real, convert the page to a picture and redact it
          in the photo editor.
        </Warn>
      </>
    ),
  },
  {
    id: 'spreadsheets',
    group: 'Documents',
    title: 'Spreadsheets',
    keywords: 'excel xlsx csv tsv formula function sheet cell format freeze sort filter',
    body: (
      <>
        <p>
          Spreadsheets work like Excel or Google Sheets: a formula bar, sheet tabs along the bottom, a formatting toolbar and right-click menus on
          cells, rows and columns.
        </p>
        <Defs
          rows={[
            [<>Home</>, <>Fonts, colours, borders, alignment, wrapping, merging and number formats.</>],
            [<>Insert</>, <>Rows and columns around the selection, a new sheet, today's date and the current time.</>],
            [<>Formulas</>, <><Ui>AutoSum</Ui> totals the selected numbers in the row below them (<Ui>Average</Ui>, <Ui>Count</Ui>, <Ui>Max</Ui> and <Ui>Min</Ui> work the same way), followed by the function library by category.</>],
            [<>Data</>, <><Ui>Sort A→Z</Ui> / <Ui>Sort Z→A</Ui> by the active cell's column (a heading row and total rows stay put), filter, <Ui>Remove duplicates</Ui>, <Ui>Text to columns</Ui> and <Ui>Trim spaces</Ui>.</>],
            [<>View</>, <><Ui>Freeze panes</Ui> keeps the rows above and columns left of the selected cell in view; <Ui>Freeze top row</Ui>, <Ui>Freeze first column</Ui> and <Ui>Unfreeze panes</Ui> do what they say. Zoom and gridlines are here too.</>],
          ]}
        />
        <ul>
          <li>Type <K>=</K> to start a formula, for example <code>=SUM(B2:B20)</code>. More than 400 functions are available.</li>
          <li>Drag the small square at the corner of a selection (the fill handle) to continue a series or copy a formula.</li>
          <li>Use the toolbar for fonts, colours, borders, alignment, wrapping, merging and number formats (currency, percent, dates).</li>
          <li>Freeze panes, sort, filter, hide rows and columns, and find &amp; replace work as in Excel.</li>
          <li>Add, rename, colour and reorder sheets with the tabs at the bottom.</li>
        </ul>
        <h3>What is saved</h3>
        <p>
          .xlsx keeps all sheets, values, formulas, formatting, merged cells, column widths, frozen panes and hidden rows and columns. Charts,
          pictures, comments, conditional formatting and macros are not kept; the app tells you when a file you open uses them. CSV and TSV save
          only the values of the current sheet.
        </p>
        <h3>Save as a database</h3>
        <p>
          <Ui>Save as / Convert</Ui> → <Ui>SQLite database</Ui> turns the workbook into a database with one table per sheet. The row of column
          headings becomes the column names. Where a sheet's heading row is not clear (every column is text, the first row has numbers or gaps, a
          title sits above the headings), you are asked: pick the row that holds the names, choose <Ui>No heading row</Ui>, or type the names
          yourself. Values are saved (formula results rather than formulas), dates as ISO text; the new database then opens for editing.
        </p>
        <h3>Large workbooks</h3>
        <p>
          Big Excel and CSV files (tens of megabytes, hundreds of thousands of rows) are read and written a piece at a time, with a progress bar, so
          the file, its text and its cells are never all in memory at once. A 150 MB workbook with a million rows opens in well under a minute on a
          recent computer. Auto-save is paused for workbooks this size: press <Keys k="Ctrl+S" /> to save.
        </p>
        <p>
          How much the grid can hold depends on the device: about 40 million filled cells on a computer with 8 GB of memory or more, fewer on an
          older laptop or a phone (the limit is worked out from the memory the device reports, so it stops before the page runs out). A file past
          that limit is not refused: Editor offers to open it as a <strong>database</strong> instead. Each sheet becomes a table, read straight
          from the file a row at a time, which you can page through, edit, search with SQL and save as a SQLite file. Values are kept (formula
          results rather than formulas, dates as ISO text); formatting is not, and the original file is not changed.
        </p>
        <p>
          On a large sheet, anything that has to go through every row (filtering, sorting, replacing, removing duplicates, inserting or deleting
          rows, undo) shows a spinner while it runs, so you can see that the editor is working.
        </p>
        <h3>Column widths</h3>
        <p>
          Drag the line at the right of a column's letter to resize it. Double-click that line (or right-click the letter and choose{' '}
          <Ui>Fit for data</Ui>) to fit the column to its widest value: every row of the column is measured, not just the rows on screen. Select
          several columns first to fit them all.
        </p>
        <Tip>On a phone the sheet opens zoomed to fit. Drag with one finger to scroll, tap to select a cell, and double-tap to edit it.</Tip>
      </>
    ),
  },
  {
    id: 'slides',
    group: 'Documents',
    title: 'Presentations (PowerPoint, Google Slides)',
    keywords: 'powerpoint pptx ppsx slides presentation deck google slides keynote slide show transition theme layout notes bullet shape table picture',
    body: (
      <>
        <p>
          Open a PowerPoint file (<code>.pptx</code>, also <code>.ppsx</code> shows and <code>.potx</code> templates), or choose <Ui>New</Ui> →{' '}
          <Ui>Blank presentation</Ui>. <Ui>Save</Ui> writes a <code>.pptx</code> that opens in PowerPoint, Google Slides and Keynote.
        </p>
        <Note title="Google Slides, Keynote and old .ppt files.">
          A Google Slides presentation lives online, so download it first: in Google Slides choose <Ui>File ▸ Download ▸ Microsoft PowerPoint</Ui>{' '}
          and open that file here. To send one back, upload the saved <code>.pptx</code> to Google Drive and open it with Google Slides. From
          Keynote use <Ui>File ▸ Export To ▸ PowerPoint</Ui>. PowerPoint 97–2003 files (<code>.ppt</code>) and OpenDocument presentations
          (<code>.odp</code>) need saving as <code>.pptx</code> in PowerPoint, Google Slides or LibreOffice first.
        </Note>
        <h3>The window</h3>
        <p>
          Slides are listed on the left: click one to work on it, drag it to reorder. The slide itself is in the middle, with speaker notes
          under it. The ribbon across the top has five tabs: <Ui>Home</Ui>, <Ui>Insert</Ui>, <Ui>Design</Ui>, <Ui>Transitions</Ui> and{' '}
          <Ui>Slide Show</Ui>.
        </p>
        <h3>Slides and layouts</h3>
        <ul>
          <li><Ui>New slide</Ui> (<K>Ctrl</K>+<K>M</K>) adds a slide after the current one; choose its layout from the menu: Title, Title and content, Section header, Two content, Title only or Blank.</li>
          <li><Ui>Layout</Ui> changes the layout of the current slide. Text you have typed moves into the matching boxes of the new layout.</li>
          <li>Duplicate (<K>Ctrl</K>+<K>D</K> with nothing selected) and delete are beside it. <Ui>Slide Show ▸ Hide this slide</Ui> keeps a slide in the file but skips it when presenting.</li>
        </ul>
        <h3>Text</h3>
        <ul>
          <li>Click a “Click to add…” box and type, or double-click any text. With a shape selected, just start typing. <K>Esc</K> finishes.</li>
          <li><K>Enter</K> starts a new paragraph (a new bullet); <K>Tab</K> and <K>Shift</K>+<K>Tab</K> move a bullet in or out a level.</li>
          <li>Font, size, bold, italic, underline, strikethrough, colour and links apply to the selected words while you are typing, or to the whole box when the box is selected. So do bullets, numbering, alignment, line spacing and vertical alignment.</li>
          <li>Text pasted from elsewhere comes in as plain text, taking the formatting of where it lands.</li>
        </ul>
        <h3>Shapes, pictures, lines and tables</h3>
        <ul>
          <li><Ui>Insert</Ui> adds a text box, a picture (or paste one), one of 24 shapes, a line or arrow, a table, or a chart.</li>
          <li>Drag to move; red guides appear when an edge or centre lines up with the slide or another object (hold <K>Alt</K> to move freely, <K>Shift</K> to keep to a straight line). Arrow keys nudge by 1 px, with <K>Shift</K> by 10.</li>
          <li>Drag a round handle to resize (<K>Shift</K> keeps the proportions) and the handle above the object to rotate (<K>Shift</K> snaps to 15°).</li>
          <li><K>Shift</K>-click or drag a box around several objects to select them together; <Ui>Align</Ui> lines them up or spaces them evenly. One object alone is aligned to the slide.</li>
          <li><Ui>Fill</Ui>, <Ui>Outline</Ui>, outline width and style, <Ui>Shadow</Ui>, and the front / back buttons are in the <Ui>Shape</Ui> and <Ui>Arrange</Ui> groups of the Home tab.</li>
          <li>In a table, double-click a cell to type; <K>Tab</K> moves to the next cell and adds a row after the last one. With the table selected, the <Ui>Table</Ui> group adds or removes rows and columns and switches the header row and banding. <Ui>Fill</Ui> colours the cell being edited.</li>
          <li><K>Ctrl</K>+<K>C</K>, <K>X</K>, <K>V</K> and <K>D</K> copy, cut, paste and duplicate objects; <K>Del</K> removes them.</li>
        </ul>
        <h3>Charts</h3>
        <p>
          <Ui>Insert ▸ Chart</Ui> adds a column, bar, line or pie chart with sample numbers. Select it (or double-click it) and choose{' '}
          <Ui>Edit data…</Ui>: the data is a small table as text, one row per line, with the series names in the first row and the categories
          in the first column. Type it, or paste a range copied from a spreadsheet. The <Ui>Chart</Ui> group also changes the chart type, its
          title and whether the legend shows; the colours follow the theme. Charts in files from PowerPoint or Google Slides (column, bar,
          line, area and pie) open as editable charts too.
        </p>
        <Note title="Charts in PowerPoint.">
          A chart saved here carries its numbers inside the chart, so PowerPoint, Google Slides and LibreOffice all draw it, but PowerPoint's
          own <i>Edit Data</i> button (which needs an embedded Excel sheet) is not available for it. Change the numbers here instead.
        </Note>
        <h3>Design</h3>
        <p>
          <Ui>Design</Ui> has seven themes (colours and fonts for the whole deck), the slide size (16:9, 4:3, 16:10, A4, portrait), and the
          background of the current slide: a colour, a two-colour gradient or a picture, with <Ui>Apply to all</Ui>.
        </p>
        <h3>Finding text and sorting slides</h3>
        <ul>
          <li><K>Ctrl</K>+<K>F</K> (or the magnifier at the top right) opens <Ui>Find and replace</Ui>: <Ui>Find next</Ui> jumps to the next slide and object containing the text; <Ui>Replace all</Ui> changes it on every slide and in the speaker notes, keeping its formatting.</li>
          <li>The grid button beside it is the <b>slide sorter</b>: every slide at once. Drag slides to reorder them; double-click one to go back to editing it.</li>
        </ul>
        <h3>Transitions and the slide show</h3>
        <p>
          <Ui>Transitions</Ui> sets how the current slide arrives (Fade, Push, Wipe, Cover, Zoom) and how long it takes. <K>F5</K> or{' '}
          <Ui>Slide Show ▸ From beginning</Ui> presents full screen; <K>Shift</K>+<K>F5</K> starts from the current slide.
        </p>
        <Shortcuts
          rows={[
            ['→ / Space / click', <>Next slide</>],
            ['← / right-click', <>Previous slide</>],
            ['Home / End', <>First / last slide</>],
            ['B', <>Black screen, and back</>],
            ['S', <>Show or hide the speaker notes of the current slide</>],
            ['Esc', <>End the show</>],
          ]}
        />
        <h3>Saving and exporting</h3>
        <p>
          <Ui>Save as</Ui> offers a PowerPoint presentation (<code>.pptx</code>), a PowerPoint show (<code>.ppsx</code>, opens straight into the
          slide show), a PDF with one page per slide, or every slide as a PNG picture in a ZIP.
        </p>
        <p>
          <Ui>Protect</Ui> sets a password that PowerPoint asks for when the file is opened (Microsoft Office's standard AES-256
          encryption); it is applied the next time you save. A presentation that arrives with a password asks for it on opening and keeps
          it when saved, until you remove it in <Ui>Protect</Ui>. PDF and picture copies are not protected.
        </p>
        <Warn title="What is not carried over from other programs.">
          SmartArt, video and audio, animations of individual objects, slide masters, and special charts (scatter, radar, stock, combined
          types) are not edited here. A grey box marks the place of such an object and a message says so on opening: saving would leave it
          out, so keep the original. Charts that are drawn keep their type, title, legend and numbers, but not custom colours or axis settings.
          Artwork from the file's slide master (logos, bands) is copied onto each slide. Freeform shapes are shown as rectangles, and fonts
          that are not on this computer are replaced by similar ones.
        </Warn>
      </>
    ),
  },
  {
    id: 'databases',
    group: 'Documents',
    title: 'Databases (SQLite, LiteDB)',
    keywords: 'sqlite litedb database db table sql query row column edit collection large',
    body: (
      <>
        <p>
          Open a local SQLite file (<code>.sqlite</code>, <code>.sqlite3</code>, <code>.db</code>, <code>.db3</code>) to browse tables and views, edit
          cells, add or delete rows, and run SQL. The database is loaded entirely into memory on this device; nothing is uploaded.
        </p>
        <p>
          To start a database from scratch, choose <Ui>New</Ui> → <Ui>Blank database</Ui> (or, in a blank document, click the format label in the
          status bar and pick <Ui>SQLite database</Ui>). Press <Ui>New table</Ui>, name it and list its columns; the first <Ui>Save</Ui> asks where to
          keep the <code>.sqlite</code> file.
        </p>
        <p>
          <strong>LiteDB</strong> files (the <code>.db</code> files many Windows apps keep their data in) open too: each collection is shown as a
          table with a column per field, and nested values as JSON text you can query with <code>json_extract()</code>. <Ui>Save</Ui> writes your
          changes back to the same file in LiteDB's own format, so the program that owns it keeps working: rows you did not touch are written back
          exactly as they were, edited fields keep their type (dates, Guids, whole numbers), new rows get an <code>_id</code> of the collection's
          kind, and indexes are rebuilt. The first save keeps the original beside it as <code>.bak</code> (a download in the browser). Close the
          other program before saving. <Ui>Save as</Ui> offers a LiteDB copy or a SQLite one. LiteDB 5 files, password-protected files and
          databases with expression indexes open as a copy that saves to SQLite instead.
        </p>
        <Defs
          rows={[
            [<>Tables list</>, <>Pick a table or view on the left. Views are read-only; tables can be edited.</>],
            [<>Edit cells</>, <>Click a cell, change the value, then leave the cell (or press Enter). Empty text becomes NULL when the cell was empty or null.</>],
            [<>Add / delete rows</>, <><Ui>Add row</Ui> inserts a new row. Select rows with the checkboxes and press <Ui>Delete</Ui>.</>],
            [<>New table / Add column</>, <>The <Ui>+</Ui> above the tables list makes a table (name, columns, and an optional numbered <code>id</code> column). <Ui>Add column</Ui> adds a column at the end of the table on screen.</>],
            [<>Resize a column</>, <>Drag the right edge of its heading. Double-click that edge to fit the column to its widest value in the whole table, not just the page on screen.</>],
            [<>Rearrange columns</>, <>Press a heading and drag it left or right; a line shows where it will land. This changes how the table is shown, not how it is stored. SQL results can be resized and rearranged the same way.</>],
            [<>SQL</>, <><Ui>SQL</Ui> opens a console. Run statements with the button or <Keys k="Ctrl+Enter" />. SELECT results appear in the grid; other statements refresh the schema.</>],
            [<>Save</>, <>Save writes the whole database file back (or downloads a copy in the browser). Auto-save works once the file has a place to write.</>],
          ]}
        />
        <Note>Databases up to 2 GB open (rows are shown 200 at a time, so table size doesn't slow the grid); above 48 MB auto-save is paused and you save with <Keys k="Ctrl+S" />. Other apps' private <code>.db</code> formats (Access, Thumbs.db…) are not databases Editor can read. Binary (BLOB) values are shown but not edited in place. Password-protected or encrypted SQLite files are not supported.</Note>
      </>
    ),
  },

  // ───────────────────────────── Photos ─────────────────────────────
  {
    id: 'photo-quick',
    group: 'Photos',
    title: 'Quick photo editing',
    keywords: 'photo image crop rotate flip resize adjust filter text arrow draw redact blur pixelate face plate',
    body: (
      <>
        <p>Photos open in Quick edit: one picture, with the tools along the top.</p>
        <Defs
          rows={[
            [<>Crop</>, <>Drag the frame's edges or corners, or pick an <Ui>Aspect ratio</Ui> (1:1, 4:5, 16:9, 9:16 story…). Press <K>Enter</K> to apply, <K>Esc</K> to cancel.</>],
            [<>Rotate / Flip</>, <>Turn by 90° or mirror the picture.</>],
            [<>Resize</>, <>Set a new width and height in pixels; untick <Ui>Keep proportions</Ui> to change one without the other.</>],
            [<>Adjust &amp; filters</>, <>One-click looks, plus sliders for exposure, brightness, contrast, highlights, shadows, saturation, warmth, hue and vignette.</>],
            [<>Text · Arrow · Line · Rectangle · Ellipse · Draw</>, <>Add labels and markings. They stay editable until you save: select one to move it, change its colour or delete it.</>],
            [<>Insert image</>, <>Add a logo or sticker on top.</>],
            [<>Redact</>, <>Drag over faces, licence plates or text to <Ui>Pixelate</Ui>, <Ui>Blur</Ui> or cover them with a <Ui>Black box</Ui>.</>],
          ]}
        />
        <Tip>Use Pixelate or Black box for anything private: a light blur can sometimes be reversed, a coarse pixelation can't.</Tip>
        <Note>Saved copies never contain camera details or the GPS location.</Note>
        <p>
          In the desktop app, <Ui>Pro</Ui> in the status bar opens the same picture in <Go to="photo-pro">Pro Photo</Go> for layers, masks and
          retouching.
        </p>
      </>
    ),
  },
  {
    id: 'photo-pro',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: the workspace',
    desktop: true,
    keywords: 'pro photoshop psd layers workspace',
    body: (
      <>
        <p>
          Pro Photo is a layered editor in the style of Photoshop. Open a photo and click <Ui>Pro</Ui> in the status bar, or open a <code>.psd</code>{' '}
          file directly.
        </p>
        <Defs
          rows={[
            [<>Menu bar</>, <><Ui>Edit</Ui> (undo, cut/copy/paste, fill, Free Transform), <Ui>Image</Ui> (size, canvas, rotate, flip, flatten), <Ui>Layer</Ui>, <Ui>Select</Ui>, <Ui>Filter</Ui>.</>],
            [<>Tools (left)</>, <>Move, selections, brushes, retouching, fills, type, shapes, eyedropper and hand. The bar above the picture shows the current tool's options.</>],
            [<>Layers panel (right)</>, <>The stack of layers: top layers cover lower ones.</>],
            [<>Properties panel (right)</>, <>Settings of the selected layer, such as an adjustment's curve or a text layer's font.</>],
          ]}
        />
        <h3>Saving</h3>
        <p>
          Save as Photoshop (<code>.psd</code>) to keep every layer, mask, blend mode and adjustment layer; Photoshop, GIMP, Affinity and Photopea
          open it. Saving as JPEG or PNG flattens the picture into a single layer, so Save as always suggests .psd for layered work.
        </p>
        <p>
          Switching back to <Ui>Quick edit</Ui> flattens the layers (the app asks first).
        </p>
        <Note>Text, shape and fill layers are stored as pixels in the .psd. Layer styles (shadows, strokes) in files from Photoshop open as pixels.</Note>
        <h3>Before / after, tool pop-outs and themes</h3>
        <ul>
          <li>
            <b>Quick Compare.</b> The split-square button at the top right (or <K>\</K>, or <Ui>View ▸ Compare side by side</Ui>) shows the
            picture as it was opened on one side of a divider and your edit on the other. Click again for top and bottom, and once more to
            stop. Drag the divider's handle to sweep across the picture; zoom and pan work as usual, so you can inspect a detail at 400%.
            You can keep editing while comparing.
          </li>
          <li>
            <b>Tool pop-outs.</b> Tools with a small corner mark have relatives: rest the pointer on one and a panel slides out with the
            others and their shortcut keys (for example Spot Healing, Remove and Patch). The rail remembers the one you used last, and
            pressing a shortcut key repeatedly steps through the tools that share it.
          </li>
          <li>
            <b>Themes.</b> <Ui>View ▸ Theme</Ui> switches between Graphite, Midnight (darker, higher contrast) and Light, and the colour
            dots under it set the accent colour. The choice is remembered.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'pro-layers',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: layers, blend modes and masks',
    desktop: true,
    keywords: 'layer blend mode opacity mask hide reveal merge duplicate fill',
    body: (
      <>
        <h3>Layers</h3>
        <ul>
          <li>Add a layer with the Layers panel buttons or the <Ui>Layer</Ui> menu: <Ui>New Layer</Ui>, <Ui>New Fill Layer</Ui> (solid colour or gradient), or an adjustment layer.</li>
          <li><Ui>Layer via Copy</Ui> (<Keys k="Ctrl+J" />) copies the selected area to a new layer; <Ui>Layer via Cut</Ui> (<Keys k="Ctrl+Shift+J" />) moves it.</li>
          <li>The arrow buttons under the Layers panel move the selected layer up or down the stack. The eye hides a layer; the padlock protects it from changes.</li>
          <li>Each layer has an opacity and a <b>blend mode</b>, which sets how it mixes with what's below.</li>
          <li><Ui>Merge Down</Ui> joins a layer with the one under it; <Ui>Flatten Image</Ui> joins them all.</li>
        </ul>
        <Defs
          rows={[
            [<>Multiply</>, <>Darkens: white disappears. Good for shadows and line art.</>],
            [<>Screen</>, <>Lightens: black disappears. Good for light leaks, glows and fire.</>],
            [<>Overlay / Soft light</>, <>Adds contrast; use a grey-based layer to dodge and burn without touching the photo.</>],
            [<>Color / Hue / Saturation / Luminosity</>, <>Take one property from the layer, keep the rest from below; for example, Color tints a black-and-white photo.</>],
          ]}
        />
        <h3>Masks: hide part of a layer without erasing it</h3>
        <Steps>
          <li>Select the layer. Optionally make a selection first.</li>
          <li><Ui>Layer ▸ Reveal All</Ui> adds a white mask that shows everything; <Ui>Reveal Selection</Ui> shows only the selected area.</li>
          <li>Click the mask thumbnail beside the layer so it is outlined; you are now painting on the mask.</li>
          <li>Paint with <b>black to hide</b> and <b>white to show</b>; grey shows partly. A soft brush gives smooth transitions.</li>
          <li>Click the layer thumbnail to go back to painting the picture itself.</li>
        </Steps>
        <Tip>A mask can always be repainted, so nothing is lost. <Ui>Disable Mask</Ui> lets you compare; <Ui>Delete Mask</Ui> removes it.</Tip>
      </>
    ),
  },
  {
    id: 'pro-adjust',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: adjustment layers',
    desktop: true,
    keywords: 'adjustment curves levels hue saturation color balance black white exposure vibrance photo filter threshold posterize invert non-destructive',
    body: (
      <>
        <p>
          An adjustment layer changes the colours of <b>every layer below it</b> without changing their pixels. You can retune it, hide it or delete
          it at any time.
        </p>
        <Steps>
          <li><Ui>Layer ▸ New Adjustment Layer</Ui> and pick one: Curves, Levels, Hue/Saturation, Color Balance, Black &amp; White, Exposure, Brightness/Contrast, Vibrance, Photo Filter, Clarity, Dehaze, Grain, Color Lookup (LUT), Invert, Threshold or Posterize.</li>
          <li>Set it in the <Ui>Properties</Ui> panel.</li>
          <li>To affect only part of the picture, select that part first: the adjustment gets a mask (see <Go to="pro-layers">masks</Go>).</li>
        </Steps>
        <h3>Curves</h3>
        <p>
          The graph maps input brightness (left to right: shadows → highlights) to output brightness. Click the line to add a point and drag it:
          up brightens that range, down darkens it. A gentle S-shape (lift the highlights, lower the shadows) adds contrast. Double-click a point to
          remove it.
        </p>
        <h3>Levels</h3>
        <p>
          Move the input black and white sliders inwards, to where the histogram starts and ends, to give a flat photo full contrast;{' '}
          <Ui>Auto</Ui> does it for you. <Ui>Midtones (γ)</Ui> brightens or darkens the mid-tones.
        </p>
        <h3>Clarity, Dehaze, Grain and LUTs</h3>
        <Defs
          rows={[
            [<>Clarity</>, <>Adds contrast to midtone detail (texture, clouds, fabric) while leaving the darkest and brightest areas alone, so nothing clips. Negative values give a soft glow.</>],
            [<>Dehaze</>, <>Works out how much haze lies over each part of the picture and its colour, then removes it: distant hills, mist and flat, milky photos regain depth. Negative values add haze.</>],
            [<>Grain</>, <>Film grain that is strongest in the midtones. <Ui>Size</Ui> is in image pixels; <Ui>Roughness</Ui> goes from soft clumps to sharp speckle. The pattern is fixed to the picture, so it does not change while you work.</>],
            [<>Color Lookup (LUT)</>, <>Remaps every colour through a 3D table for a complete look. Choose a built-in look (Teal &amp; Orange, Warm film, Cool fade, Bleach bypass, Noir) or <Ui>Load .cube…</Ui> to use a LUT file from a camera maker or colourist. <Ui>Strength</Ui> blends it with the original.</>],
          ]}
        />
        <Note title="Saving to Photoshop.">
          Photoshop has no matching layer types for these four, so in a <code>.psd</code> each is saved as a pixel layer that holds the picture
          as it looks at that point. The file opens looking the same, but that layer is no longer adjustable there.
        </Note>
      </>
    ),
  },
  {
    id: 'pro-select',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: selections',
    desktop: true,
    keywords: 'selection marquee lasso magic wand feather inverse deselect add subtract intersect',
    body: (
      <>
        <p>A selection limits painting, filters, fills, copying and new adjustment layers to one area. It shows as moving dashes.</p>
        <Defs
          rows={[
            [<>Rectangular · Elliptical Marquee (<K>M</K>)</>, <>Drag a rectangle or an ellipse.</>],
            [<>Lasso (<K>L</K>)</>, <>Draw around an area freehand.</>],
            [<>Magic Wand (<K>W</K>)</>, <>Click a colour to select similar colours. <Ui>Tolerance</Ui> sets how similar; <Ui>Contiguous</Ui> keeps it to connected pixels.</>],
          ]}
        />
        <h3>Combining selections</h3>
        <p>
          Hold <K>Shift</K> to add to the selection, <K>Alt</K> to subtract from it and <K>Shift</K>+<K>Alt</K> to keep only the overlap. The same
          modes are buttons in the tool bar.
        </p>
        <h3>Select menu</h3>
        <Shortcuts
          rows={[
            ['Ctrl+A', 'Select all'],
            ['Ctrl+D', 'Deselect'],
            ['Ctrl+Shift+I', 'Inverse: swap selected and unselected'],
          ]}
        />
        <p><Ui>Feather…</Ui> softens the edge so edits blend in; <Ui>Load Layer Transparency</Ui> selects everything visible on the layer.</p>
      </>
    ),
  },
  {
    id: 'pro-paint',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: painting and retouching',
    desktop: true,
    keywords: 'brush eraser clone stamp healing dodge burn bucket gradient type shape eyedropper hand',
    body: (
      <>
        <p>Brush tools share <Ui>Size</Ui>, <Ui>Hardness</Ui> (soft to crisp edge) and <Ui>Opacity</Ui> in the tool bar. Paint goes on the selected layer, inside the selection if there is one.</p>
        <Defs
          rows={[
            [<>Brush (<K>B</K>) · Eraser (<K>E</K>)</>, <>Paint with the foreground colour, or erase to transparency.</>],
            [<>Clone Stamp (<K>S</K>)</>, <><K>Alt</K>-click a clean area to set the source, then paint over a blemish; the source follows your brush.</>],
            [<>Spot Healing (<K>J</K>)</>, <>Click or brush over a spot or dust; it's replaced with texture from around it.</>],
            [<>Remove (<K>J</K> again)</>, <>Paint over a whole object (a person, a sign, a cable). When you let go it is replaced with background rebuilt from the surrounding picture, texture included. <Ui>Remove its shadow too</Ui> also clears the darker area attached to the object. For a precise outline, select the object instead and use <Ui>Edit ▸ Content-Aware Fill</Ui> (<K>Shift</K>+<K>Del</K>).</>],
            [<>Patch (<K>J</K> a third time)</>, <>Draw around a flaw, then drag from inside that selection to an area of clean texture. That area is copied in and its colour and brightness are blended to the surroundings, so skin or sky copied from a lighter place still matches.</>],
            [<>Dodge · Burn (<K>O</K>)</>, <>Lighten or darken where you paint.</>],
            [<>Paint Bucket · Gradient (<K>G</K>)</>, <>Fill an area of similar colour, or drag to draw a gradient from the foreground to the background colour (tick Radial for a circular one).</>],
            [<>Type (<K>T</K>) · Shape (<K>U</K>)</>, <>Make a text or shape layer; edit it later in Properties.</>],
            [<>Eyedropper (<K>I</K>)</>, <>Pick the foreground colour from the picture; <K>Alt</K>-click picks the background colour.</>],
            [<>Move (<K>V</K>) · Hand (<K>H</K>)</>, <>Move the layer, or scroll around a zoomed picture.</>],
          ]}
        />
        <Tip>Retouch on a duplicate of the photo layer (<Keys k="Ctrl+J" />), so you can compare with the original or lower its opacity.</Tip>
      </>
    ),
  },
  {
    id: 'pro-filters',
    group: 'Pro Photo (layers)',
    title: 'Pro Photo: filters, size and transform',
    desktop: true,
    keywords: 'filter blur gaussian sharpen unsharp mask noise median motion emboss edges image size canvas transform rotate',
    body: (
      <>
        <p>
          <Ui>Filter</Ui>: Gaussian Blur, Unsharp Mask (sharpen), Add Noise, Median (removes speckles), Motion Blur, Emboss and Find Edges. A filter
          applies to the selected layer, inside the selection if there is one.
        </p>
        <p>
          <Ui>Image</Ui>: <Ui>Image Size…</Ui> scales everything; <Ui>Canvas Size…</Ui> adds or trims space around the picture (pick an anchor);
          rotate and flip the whole canvas; <Ui>Flatten Image</Ui>.
        </p>
        <p>
          <Ui>Edit ▸ Free Transform</Ui> (<Keys k="Ctrl+T" />) moves, scales and rotates the selected layer.
        </p>
      </>
    ),
  },

  // ───────────────────────────── Video & audio ─────────────────────────────
  {
    id: 'vector',
    group: 'Vector Studio (drawings)',
    title: 'Vector Studio: the workspace',
    desktop: true,
    keywords: 'vector illustrator ai svg drawing pen path artboard logo icon',
    body: (
      <>
        <p>
          Vector Studio is a drawing editor in the style of Illustrator. Choose <Ui>New ▸ Blank drawing</Ui>, or open an <code>.svg</code> or Adobe
          Illustrator <code>.ai</code> file. Artwork is made of paths, type and placed pictures that stay sharp at any size.
        </p>
        <Defs
          rows={[
            [<>Menu bar</>, <><Ui>Object</Ui> (group, arrange, clipping masks, compound paths, lock / hide, place and trace images), <Ui>Path</Ui> (join, outline stroke, offset, simplify, pathfinder), <Ui>Type</Ui>, <Ui>Select</Ui>. The current tool's options sit beside them.</>],
            [<>Tools (left)</>, <>Selection and direct selection, pen, curvature, pencil, blob brush, line and shapes, type, eraser, scissors, shape builder, gradient, mesh, eyedropper, artboard, hand and zoom. Hover a tool for its shortcut.</>],
            [<>Panels (right)</>, <>Appearance (fill, stroke, opacity, blend mode), Color, Gradient, Swatches, Color guide, Transform &amp; align, Pathfinder, Character &amp; paragraph, Layers and Artboards.</>],
          ]}
        />
        <h3>Opening and saving</h3>
        <Defs
          rows={[
            [<>SVG</>, <>The working format. A drawing saved here reopens exactly: artboards, layers, meshes, text settings and swatches. Every browser and vector app shows the same file as a normal SVG. If another program changes the file, Editor reads its version of the drawing.</>],
            [<>Illustrator (.ai)</>, <>Files saved with <em>Create PDF Compatible File</em> (Illustrator's default) open as editable paths, gradients, text and images, one artboard per page. Live effects, symbols and Illustrator's own layer names are flattened into plain objects. The .ai file is never overwritten: Save writes an SVG beside it. <Ui>Save as</Ui> can write an .ai file that Illustrator opens.</>],
            [<>PDF</>, <>One vector page per artboard.</>],
            [<>PNG, JPEG, WebP</>, <>A picture of one artboard at 0.5× to 8×, with a transparent or coloured background.</>],
          ]}
        />
        <Note>Text is written as outlines in .ai and PDF files, so it looks the same on every computer but is no longer editable type there. Keep the SVG as your master copy.</Note>
        <h3>Moving around</h3>
        <ul>
          <li>Scroll to pan, <K>Ctrl</K> + scroll to zoom, hold <K>Space</K> and drag to pan. <K>Ctrl</K>+<K>0</K> fits the artboard, <K>Ctrl</K>+<K>1</K> is 100 %.</li>
          <li>Dragging an object snaps it to artboard edges and centres and to other objects (pink guides); hold <K>Ctrl</K> to move freely, <K>Shift</K> to keep to one axis, <K>Alt</K> to drag out a copy.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'vector-draw',
    group: 'Vector Studio (drawings)',
    title: 'Drawing and editing paths',
    desktop: true,
    keywords: 'pen curvature pencil blob brush line anchor handle bezier scissors eraser pathfinder shape builder unite subtract',
    body: (
      <>
        <Defs
          rows={[
            [<>Pen <K>P</K></>, <>Click for corner points, drag for curves. Click the first point to close the path; <K>Enter</K> ends an open one. On a selected path, click a segment to add a point, a point to remove it, or an end point to carry on drawing.</>],
            [<>Curvature <K>Shift</K>+<K>~</K></>, <>Click to place points and the curve flows through them; double-click for a corner.</>],
            [<>Pencil <K>N</K></>, <>Draw freehand; the line is smoothed into a few points (set <Ui>Smoothness</Ui>). Ending near the start closes the shape.</>],
            [<>Blob brush <K>Shift</K>+<K>B</K></>, <>Paints filled shapes. Strokes that touch a blob of the same colour merge with it.</>],
            [<>Line and shapes</>, <>Line <K>\</K>, rectangle <K>M</K> (with a corner radius), ellipse <K>L</K>, polygon <K>Y</K>, star <K>S</K>. <K>Shift</K> constrains, <K>Alt</K> draws from the centre; a click makes a default size.</>],
            [<>Direct selection <K>A</K></>, <>Click a path to show its anchor points; drag points, or the handles of a selected point. <K>Alt</K>-drag a handle to break a smooth point; <Ui>Corner</Ui> / <Ui>Smooth</Ui> convert points; <K>Delete</K> removes them.</>],
            [<>Eraser <K>Shift</K>+<K>E</K></>, <>Rubs out part of the selected objects, or of everything it touches when nothing is selected.</>],
            [<>Scissors <K>C</K></>, <>Click a path to cut it there.</>],
            [<>Shape builder <K>Shift</K>+<K>M</K></>, <>Select overlapping shapes, then drag across the regions to merge into one. <K>Alt</K>-click a region to remove it.</>],
          ]}
        />
        <h3>Pathfinder</h3>
        <p>
          Select two or more paths and use the <Ui>Pathfinder</Ui> panel: <Ui>Unite</Ui>, <Ui>Minus front</Ui>, <Ui>Intersect</Ui>, <Ui>Exclude</Ui>,
          and <Ui>Divide</Ui>, <Ui>Trim</Ui>, <Ui>Merge</Ui>, <Ui>Crop</Ui>, <Ui>Outline</Ui>, <Ui>Minus back</Ui>. Curves stay curves. Convert text
          to outlines first to combine it with shapes.
        </p>
        <h3>More under Path and Object</h3>
        <ul>
          <li><Ui>Outline stroke</Ui> turns a stroke into a filled shape; <Ui>Offset path</Ui> makes a larger or smaller copy; <Ui>Simplify</Ui> removes surplus points; <Ui>Join</Ui> <K>Ctrl</K>+<K>J</K> connects open ends.</li>
          <li><Ui>Make clipping mask</Ui> <K>Ctrl</K>+<K>7</K>: the topmost selected path masks the rest. <Ui>Make compound path</Ui> <K>Ctrl</K>+<K>8</K>: overlaps become holes.</li>
          <li><Ui>Place image</Ui> adds a picture; <Ui>Image trace</Ui> turns it into flat-coloured shapes (2–24 colours, or black and white).</li>
        </ul>
      </>
    ),
  },
  {
    id: 'vector-color',
    group: 'Vector Studio (drawings)',
    title: 'Colour, gradients, type and artboards',
    desktop: true,
    keywords: 'swatch harmony gradient mesh color guide text outline type on path character paragraph style artboard export icon',
    body: (
      <>
        <h3>Colour</h3>
        <ul>
          <li>In <Ui>Appearance</Ui>, pick <Ui>Fill</Ui> or <Ui>Stroke</Ui> (<K>X</K> switches, <K>Shift</K>+<K>X</K> swaps, <K>/</K> is none, <K>D</K> the default white and black), then set it in <Ui>Color</Ui> as hex, HSB, RGB or CMYK.</li>
          <li><Ui>Swatches</Ui> belong to the document: <Ui>+</Ui> adds the current colour or gradient, <K>Alt</K>-click removes one.</li>
          <li><Ui>Color guide</Ui> suggests colours that go with the current one (complementary, analogous, triad, shades…); <Ui>Save</Ui> adds them to the swatches.</li>
          <li>The eyedropper <K>I</K> copies another object's fill and stroke.</li>
        </ul>
        <h3>Gradients and meshes</h3>
        <ul>
          <li>Choose <Ui>Linear</Ui> or <Ui>Radial</Ui>, then edit the stops on the gradient bar: click to add, drag to move, select one to recolour it or set its transparency. Drag across the object with the Gradient tool <K>G</K> to set direction and length.</li>
          <li>The Mesh tool <K>U</K> gives soft, photographic shading: click inside a shape to add mesh lines, click a point and choose its colour, drag points to bend the blend. A mesh is saved in SVG as a picture clipped to the shape, and stays editable here.</li>
        </ul>
        <h3>Type</h3>
        <ul>
          <li>With the Type tool <K>T</K>: click for a line of point type, drag for a box the text wraps in, or click a path to run text along it. Double-click text to edit it; <K>Esc</K> finishes.</li>
          <li><Ui>Character &amp; paragraph</Ui> sets font, size, weight, tracking, leading and alignment. <Ui>Save</Ui> stores them as a named style you can apply to other text.</li>
          <li><Ui>Type ▸ Create outlines</Ui> <K>Ctrl</K>+<K>Shift</K>+<K>O</K> converts text to paths. Outlines come from the font's own glyphs when the app may read installed fonts, and are otherwise traced from the rendered text.</li>
        </ul>
        <h3>Artboards</h3>
        <p>
          One file can hold many canvases: pages of a layout, sizes of an advert, a set of icons. Add them from the <Ui>Artboards</Ui> panel
          (presets for print, screens and icons) or draw them with the Artboard tool <K>Shift</K>+<K>O</K>; drag one to move it with its
          artwork, drag its handles to resize it. <Ui>Save as</Ui> exports all artboards or just one.
        </p>
      </>
    ),
  },
  {
    id: 'video-quick',
    group: 'Video & audio',
    title: 'Quick video and audio editing',
    keywords: 'video audio trim cut crop rotate look filter text overlay sound volume mute fade frame gif convert mp4 mp3 extract',
    body: (
      <>
        <p>Video and sound files open in Quick edit: one file, with a player and simple tools. It's the fastest way to trim, fix or convert.</p>
        <h3>Trim the start and end</h3>
        <Steps>
          <li>Play (<K>Space</K> or <K>K</K>) or step frame by frame (<K>←</K> <K>→</K>; with <K>Shift</K>, one second).</li>
          <li>At the first frame you want, press <K>I</K> or <Ui>[ Set start</Ui>. At the last one, press <K>O</K> or <Ui>Set end ]</Ui>.</li>
          <li>You can also type exact times in <Ui>Clip start</Ui> and <Ui>Clip end</Ui>.</li>
        </Steps>
        <Defs
          rows={[
            [<>Crop · Rotate · Flip</>, <>Crop to a region, turn the video or mirror it.</>],
            [<>Look</>, <>Filters and colour sliders (exposure, contrast, saturation, warmth…).</>],
            [<>Text</>, <>Add captions; set each one's position, size, colour and when it appears and disappears.</>],
            [<>Sound</>, <>Volume, mute, and fade in/out.</>],
            [<>Save this frame</>, <>Save the current frame as a picture, or <Ui>Edit frame in the image editor</Ui>.</>],
          ]}
        />
        <h3>Saving and converting</h3>
        <p>
          <Ui>Save</Ui> writes the edited video back into the same file and format (it is re-encoded, which takes a moment).{' '}
          <Ui>Save as / Convert</Ui> lets you choose the format (MP4, WebM, MOV, MKV, animated GIF, AVI…), or just the sound (MP3, M4A, WAV,
          FLAC…), plus codec, quality, a smaller resolution or another frame rate.
        </p>
        <Tip>Trims and format changes without visual edits are copied without re-encoding where possible, so they are fast and lossless.</Tip>
        <Note>Some older formats (AVI, WMV, FLV…) are converted once when opened, which can take a while for long files.</Note>
        <p>
          For several clips, titles, animation or real mixing, switch to <Go to="studio">Studio</Go> with the status bar's <Ui>Studio</Ui> button
          (desktop app).
        </p>
      </>
    ),
  },
  {
    id: 'studio',
    group: 'Studio (video & audio)',
    title: 'Studio: overview',
    desktop: true,
    keywords: 'studio timeline premiere after effects multi-track project fstudio layout',
    body: (
      <>
        <p>
          Studio is a multi-track editor for video and sound, in the spirit of Premiere and After Effects. Combine clips, pictures, titles and music;
          animate them with keyframes; grade colour and remove green screens; and mix the sound with a full mixing console.
        </p>
        <h3>Opening Studio</h3>
        <ul>
          <li>Open a video or audio file and click <Ui>Studio</Ui> in the status bar (next to <Ui>Quick edit</Ui>). The file becomes the first clip.</li>
          <li>Or open a saved Studio project (<code>.fstudio</code>).</li>
        </ul>
        <Note>Changes made in Quick edit are not carried into Studio, and going back to Quick edit discards the Studio timeline (the app asks first). Save the project to keep it.</Note>
        <h3>The window</h3>
        <StudioMap />
        <Defs
          rows={[
            [<>Track</>, <>A row of the timeline. <b>Video tracks</b> (V1, V2…) hold pictures; higher tracks are drawn <b>on top</b> of lower ones. <b>Audio tracks</b> (A1, A2…) hold sound and each has a strip in the Mixer.</>],
            [<>Clip</>, <>One piece of media on a track: a video, a picture, a title, a colour layer or a sound.</>],
            [<>Playhead</>, <>The red line: the moment shown in the preview. Click or drag on the ruler to move it.</>],
            [<>Linked clips</>, <>A video's picture and its sound are added together and move, trim, split and delete together. <Ui>Unlink</Ui> separates them.</>],
            [<>Inspector</>, <>The panel on the right; it shows everything you can set on the selected clip.</>],
          ]}
        />
        <p>
          Next: <Go to="studio-timeline">editing on the timeline</Go> → <Go to="studio-keyframes">animating with keyframes</Go> →{' '}
          <Go to="studio-mixer">mixing the sound</Go> → <Go to="studio-export">saving and exporting</Go>.
        </p>
      </>
    ),
  },
  {
    id: 'studio-timeline',
    group: 'Studio (video & audio)',
    title: 'Studio: editing on the timeline',
    desktop: true,
    keywords: 'add media clip move trim split cut delete unlink snap zoom track mute solo lock hide',
    body: (
      <>
        <h3>Adding things</h3>
        <ul>
          <li><Ui>Add media</Ui>: choose video, audio or picture files. They are placed <b>at the playhead</b>, on the first track with room, and a new track is created if needed.</li>
          <li><Ui>Text</Ui> adds a 5-second title, and <Ui>Colour</Ui> a 5-second colour or gradient layer (see <Go to="studio-titles">titles</Go>).</li>
          <li><Ui>+ Video track</Ui> and <Ui>+ Audio track</Ui> add empty tracks.</li>
        </ul>
        <h3>Arranging clips</h3>
        <Defs
          rows={[
            [<>Select</>, <>Click a clip; it gets a yellow outline and the Inspector shows its settings.</>],
            [<>Move</>, <>Drag the clip sideways to change when it plays, or up and down onto another track of the same kind.</>],
            [<>Trim</>, <>Drag a clip's left or right edge to shorten or lengthen it. A video can't be stretched past the end of its file.</>],
            [<>Split</>, <>Put the playhead where you want to cut and press <K>S</K> (or the scissors). Linked sound is cut too.</>],
            [<>Delete</>, <><K>Delete</K> or the bin removes the selected clip (and its linked sound).</>],
            [<>Unlink</>, <>Separates a video from its sound so you can move or delete one alone.</>],
            [<>Snapping</>, <>The magnet makes clips snap to other clips' edges and to the playhead. Turn it off for free placement.</>],
            [<>Zoom</>, <><Ui>−</Ui> / <Ui>+</Ui> (or <K>-</K> / <K>=</K>) zoom the timeline; <Ui>Fit</Ui> shows everything.</>],
          ]}
        />
        <h3>Track buttons</h3>
        <p>
          At the left of each track: the eye hides a video track, the speaker mutes an audio track, <Ui>S</Ui> (solo) plays only the soloed audio
          tracks, and the padlock locks a track so its clips can't be moved by accident.
        </p>
        <Tip>Undo and redo (<Keys k="Ctrl+Z" /> / <Keys k="Ctrl+Shift+Z" />) cover every Studio change, including mixer moves.</Tip>
      </>
    ),
  },
  {
    id: 'studio-preview',
    group: 'Studio (video & audio)',
    title: 'Studio: preview and playback',
    desktop: true,
    keywords: 'play pause preview frame step position drag layer canvas',
    body: (
      <>
        <Shortcuts
          rows={[
            ['Space', 'Play / pause'],
            ['← / →', 'One frame back / forward'],
            ['Shift+← / Shift+→', 'Ten frames back / forward'],
            ['Home / End', 'Go to the start / end'],
          ]}
        />
        <h3>Placing layers by dragging</h3>
        <p>
          While paused, click a title, picture or video in the preview to select it (a dashed blue box appears) and drag it to move it. It snaps
          to the centre of the frame; hold <K>Shift</K> to move freely. If the clip's position is animated, dragging adds a keyframe at the
          playhead (see <Go to="studio-keyframes">keyframes</Go>).
        </p>
        <p>The preview plays the full mix, effects included, so what you hear is what you'll export, apart from the loudness target, which is applied when exporting.</p>
      </>
    ),
  },
  {
    id: 'studio-titles',
    group: 'Studio (video & audio)',
    title: 'Studio: titles and colour layers',
    desktop: true,
    keywords: 'text title caption lower third font outline background colour solid gradient',
    body: (
      <>
        <Steps>
          <li>Move the playhead to where the title should start and click <Ui>Text</Ui>. A title appears on a video track above your footage.</li>
          <li>In the Inspector, type the words (several lines are fine), and pick the font, size, colour, <Ui>Bold</Ui> and <Ui>Italic</Ui>.</li>
          <li><Ui>Outline</Ui> adds a coloured edge; <Ui>Background box</Ui> puts a box behind the text, which helps on busy footage.</li>
          <li>Drag the title in the preview, or set <Ui>Position X</Ui> and <Ui>Position Y</Ui> exactly.</li>
          <li>Drag the clip's edges on the timeline to set how long it shows. Add <Ui>Fade in</Ui> and <Ui>Fade out</Ui> under Compositing.</li>
        </Steps>
        <p>
          <Ui>Colour</Ui> adds a full-frame colour layer (tick <Ui>Gradient</Ui> for two colours). Use it as a background on the lowest video
          track, or set its <Ui>Width %</Ui> and <Ui>Height %</Ui> for a coloured bar or panel.
        </p>
        <h3>Ready-made animated titles</h3>
        <p>
          The <Ui>Titles…</Ui> menu in the toolbar adds a finished, animated title at the playhead. Each one is made of ordinary text and
          colour clips with keyframes, so you can retype the words, change colours and retime or reshape the motion afterwards.
        </p>
        <Defs
          rows={[
            [<>Lower third</>, <>A bar slides in at the bottom left with a name and a smaller line under it. Its four layers are linked and move together on the timeline.</>],
            [<>Fade and drift in, Slide up, Pop</>, <>A centred title that fades in while growing, rises from below, or springs in past its size and settles.</>],
            [<>Typewriter</>, <>Letters appear one at a time. The speed is the two <Ui>Typed %</Ui> keyframes; any text clip can be typed on this way.</>],
            [<>3D swing</>, <>Swings in like a door, in perspective.</>],
            [<>Scrolling credits</>, <>Lines of text roll from below the frame to above it over 12 seconds. Make the clip longer to slow it down, then move its last keyframe to the new end.</>],
          ]}
        />
        <p>
          <Ui>Anchor</Ui> decides which part of a text stays on its position when you retype it: <Ui>Left edge</Ui> for lower thirds and
          captions that should grow to the right, <Ui>Centre</Ui> for titles.
        </p>
        <h3>Logos and vector artwork</h3>
        <p>
          <Ui>Add media</Ui> also takes vector files: <b>SVG</b>, <b>Illustrator (.ai)</b> and <b>PDF</b> (first page or artboard). They are
          drawn large enough to stay sharp at twice the frame size and keep their transparent background, so a logo can be scaled up and
          animated like any picture. The artwork becomes a picture layer: its shapes and text are not editable inside Studio, so change them
          in Illustrator and add the file again. Illustrator files must be saved with <i>Create PDF Compatible File</i> on (the default).
        </p>
      </>
    ),
  },
  {
    id: 'studio-keyframes',
    group: 'Studio (video & audio)',
    title: 'Studio: animating with keyframes',
    desktop: true,
    keywords: 'keyframe animate animation motion diamond easing ease position scale rotation opacity zoom ken burns graph editor curve bezier expression wiggle loop formula data csv command palette mask track tracking 3d perspective',
    body: (
      <>
        <p>
          A keyframe stores a value at a moment in time. Studio fills in the frames in between, so with two keyframes a title can glide across the
          screen, fade in, grow or spin. Five properties can be animated: <b>Position X</b>, <b>Position Y</b>, <b>Scale</b>, <b>Rotation</b> and{' '}
          <b>Opacity</b>.
        </p>
        <h3>The diamond buttons</h3>
        <p>Each property in the Inspector's <Ui>Transform</Ui> section has a diamond beside it:</p>
        <DiamondLegend />
        <h3>Example: slide a title in from the left while it fades in</h3>
        <Steps>
          <li>Select the title clip, and move the playhead to the start of the clip. <b>The playhead must be over the clip</b> to add keyframes.</li>
          <li>Set <Ui>Position X</Ui> to a value off the left edge (for example −300) and <Ui>Opacity %</Ui> to 0.</li>
          <li>Click the diamonds of <Ui>Position X</Ui> and <Ui>Opacity %</Ui>. They fill in: two keyframes are set at this moment.</li>
          <li>Move the playhead one second later (click the ruler, or press <K>→</K> a few times with <K>Shift</K>).</li>
          <li>
            Set <Ui>Position X</Ui> to where the title should end up (half the frame width centres it) and <Ui>Opacity %</Ui> to 100. Because these
            properties are already animated, changing them <b>adds keyframes automatically</b> at the playhead.
          </li>
          <li>Press <K>Home</K>, then <K>Space</K>, to watch it.</li>
        </Steps>
        <h3>Working with keyframes</h3>
        <ul>
          <li>The <Ui>‹</Ui> and <Ui>›</Ui> arrows next to “Transform” jump the playhead to the previous or next keyframe of the clip.</li>
          <li>To change a keyframe, jump to it and change the value. To delete it, click its filled diamond.</li>
          <li>The selected clip shows small gold diamonds on the timeline where its keyframes are.</li>
          <li>Keyframe times are measured from the start of the clip, so they move with the clip when you drag it.</li>
          <li>Splitting a clip divides its animation between the two halves.</li>
          <li>Dragging a layer in the preview counts as changing Position X and Y.</li>
        </ul>
        <h3>Easing</h3>
        <p>The menu next to the arrows sets how new keyframes move into the next one:</p>
        <Defs
          rows={[
            [<>Ease in-out</>, <>Starts slowly, speeds up, slows down at the end. Natural for most motion (the default).</>],
            [<>Linear</>, <>Constant speed; mechanical, but right for scrolling credits.</>],
            [<>Ease in</>, <>Starts slowly and accelerates; for things leaving the screen.</>],
            [<>Ease out</>, <>Arrives fast and settles gently; for things entering.</>],
            [<>Hold</>, <>No movement: the value jumps at the next keyframe. Good for blinking or step-by-step reveals.</>],
            [<>Custom curve</>, <>A curve you shape yourself in the graph editor, including overshoot and bounce-back.</>],
          ]}
        />
        <h3>Expressions</h3>
        <p>
          The <Ui>ƒ</Ui> button beside every property opens a box for a formula that drives the property instead of (or on top of) its
          keyframes. <code>value</code> is what the property would be without the formula, and <code>time</code> is seconds from the start of
          the clip, so <code>value + wiggle(2, 30)</code> shakes a layer and <code>value + time * 90</code> spins it. The graph editor draws
          the result as a dotted line. A formula with a mistake is outlined in red with the reason, and the property falls back to its
          keyframes. Click <Ui>ƒ</Ui> again to remove the formula.
        </p>
        <Defs
          rows={[
            [<><code>time</code>, <code>value</code>, <code>frame</code>, <code>duration</code></>, <>Seconds into the clip; the keyframed value; the timeline frame number; the clip length. Also <code>fps</code>, <code>start</code>, <code>playhead</code>, <code>width</code>, <code>height</code>, <code>PI</code>.</>],
            [<><code>wiggle(perSecond, amount)</code></>, <>Smooth random movement: how often and how far. Each property of each clip wiggles differently.</>],
            [<><code>linear(time, t0, t1, a, b)</code>, <code>ease(…)</code></>, <>Goes from <code>a</code> to <code>b</code> between two times, at constant speed or eased.</>],
            [<><code>loopOut()</code>, <code>pingPong()</code></>, <>Repeats the property's keyframes for the rest of the clip, forwards or back and forth.</>],
            [<><code>sin cos abs min max clamp lerp floor round noise random</code></>, <>Ordinary maths. <code>a ? b : c</code>, comparisons and <code>&amp;&amp;</code> / <code>||</code> also work.</>],
            [<><code>data("column")</code></>, <>A number from an imported CSV file: one row per frame, or <code>data("column", row)</code> for a row you choose.</>],
          ]}
        />
        <p>
          <b>Data-driven animation.</b> Open the command palette and choose <Ui>Import data for expressions (CSV)</Ui>: a table with a row of
          column names followed by rows of numbers. <code>data("height")</code> then reads that column, moving one row per frame and
          gliding between rows, so a bar can grow with measurements or a marker can follow recorded positions. The data is saved in the
          project.
        </p>
        <h3>The command palette</h3>
        <p>
          Press <K>Ctrl</K>+<K>K</K> (or the <Ui>⌘</Ui> button in the toolbar) and type a few letters of what you want: “wig” finds
          <Ui>Wiggle position</Ui>, “glow” adds the Glow effect, “key sc” adds a Scale keyframe. <K>↑</K> <K>↓</K> choose, <K>Enter</K> runs,
          <K>Esc</K> closes. With a clip selected it also lists ready-made expressions, every effect, mask and fade shortcuts.
        </p>
        <h3>Masks and motion tracking</h3>
        <p>
          <Ui>Mask</Ui> → <Ui>Show only part of this layer</Ui> keeps an ellipse or rectangle of the layer and hides the rest (a yellow outline
          shows it in the preview). <Ui>Feather</Ui> softens the edge; <Ui>Invert</Ui> cuts a hole instead. The mask's position and size can be
          keyframed like any other property.
        </p>
        <p>
          On a video clip, <Ui>Track motion</Ui> makes the mask follow whatever is under it: place the mask over a face, a car or a logo, put
          the playhead where tracking should start, and press the button. Studio steps through the clip, matching the picture frame to frame,
          and writes the mask's position as keyframes. Press the button again to stop early; if the subject is lost (it leaves the frame or
          is covered), move the mask back onto it and track again from there.
        </p>
        <Tip title="Blur a moving face or number plate.">
          Put the same video on two tracks, one above the other. On the upper copy set <Ui>Blur</Ui> to about 20, add a mask over the face
          and track it. Only the masked, blurred patch of the upper copy covers the sharp video below.
        </Tip>
        <h3>3D layers</h3>
        <p>
          The <Ui>3D</Ui> section of the inspector turns any layer (video, picture, title or colour) into a flat card in space, drawn in
          perspective. <Ui>Tilt X</Ui> tips the top away from you, <Ui>Swivel Y</Ui> swings the right edge away, and <Ui>Depth Z</Ui> pushes the
          layer back (or pulls it forward with a negative value). All three can be keyframed, so a title can swing in like a door or a photo
          can fall back into the distance. <Ui>Camera lens</Ui> applies to the whole project: a short lens (24 mm) exaggerates the perspective,
          a long one (135 mm) flattens it. Layers still stack in track order; they do not pass through each other.
        </p>
        <h3>The graph editor</h3>
        <p>
          <Ui>Graph</Ui> (next to <Ui>Timeline</Ui> and <Ui>Mixer</Ui>) shows the selected clip's animation as curves: time runs left to right, the
          value runs bottom to top, and each property has its own colour. Each curve is scaled to its own range, so position and opacity can be
          compared side by side.
        </p>
        <ul>
          <li>Drag a diamond to move a keyframe in time and value. Hold <K>Shift</K> to change only the value, <K>Alt</K> to change only the time.</li>
          <li>Double-click the graph to add a keyframe to the highlighted property (click a property in the list to highlight it).</li>
          <li>Click a diamond to type its exact time and value, choose the easing of the segment that follows it, or delete it.</li>
          <li>Choose <Ui>Custom curve</Ui> and two white handles appear on the segment: drag them to shape the speed. Pull a handle above the end value for an overshoot.</li>
          <li>Untick a property to hide its curve. Click an empty part of the graph to move the playhead there.</li>
        </ul>
        <Tip title="Ken Burns zoom on a photo.">
          Put a picture on the timeline. At its first frame, keyframe <Ui>Scale %</Ui> at 100; at its last frame set it to 120 and nudge Position X
          a little. The slow push-in makes a still photo feel alive.
        </Tip>
        <Warn title="Nothing seems to change?">
          If a property has keyframes, a new value only applies at the playhead, and the other keyframes still control the rest of the clip. Jump
          between keyframes with the arrows to see them all.
        </Warn>
      </>
    ),
  },
  {
    id: 'studio-effects',
    group: 'Studio (video & audio)',
    title: 'Studio: compositing, colour and green screen',
    desktop: true,
    keywords: 'blend mode fade blur shadow colour grade look saturation chroma key green screen tolerance softness spill',
    body: (
      <>
        <h3>Compositing</h3>
        <Defs
          rows={[
            [<>Blend</>, <>How the clip mixes with the tracks below: <Ui>Screen</Ui> for light leaks and flares (black disappears), <Ui>Multiply</Ui> for shadows and textures (white disappears), <Ui>Overlay</Ui> for contrast.</>],
            [<>Fade in / out</>, <>Fades the clip's opacity at its start and end, in seconds. Two clips on different tracks that overlap, with the top one fading out, make a cross-dissolve.</>],
            [<>Blur</>, <>Softens the whole clip; useful for a blurred background copy behind portrait footage.</>],
            [<>Drop shadow</>, <>A soft shadow under the layer, which makes titles and keyed subjects stand out.</>],
          ]}
        />
        <h3>Colour grade (videos and pictures)</h3>
        <p>
          <Ui>Look</Ui> applies a ready-made style. Below it, Exposure, Contrast, Highlights, Shadows, Saturation, Temperature, Hue, Brightness and
          Vignette fine-tune the clip. To match two shots, grade the second until skin tones and whites look like the first.
        </p>
        <h3>Green screen (chroma key)</h3>
        <Steps>
          <li>Put your background (a video, picture or colour layer) on a lower video track, and the green-screen clip on the track <b>above</b> it.</li>
          <li>Select the green-screen clip and tick <Ui>Remove a background colour</Ui> under <Ui>Chroma key</Ui>.</li>
          <li>Set <Ui>Key colour</Ui> to the screen's colour: click the swatch and pick it, ideally with the colour picker's eyedropper.</li>
          <li>Raise <Ui>Tolerance</Ui> until the whole screen disappears, but stop before the subject starts to vanish.</li>
          <li>Raise <Ui>Softness</Ui> for smoother edges, such as hair.</li>
          <li><Ui>Spill</Ui> removes the green tint the screen casts on the subject's edges.</li>
        </Steps>
        <Tip>Even, wrinkle-free lighting on the screen makes a much cleaner key than any setting can.</Tip>
        <h3>Stylize effects</h3>
        <p>
          <Ui>Effects</Ui> → <Ui>Add an effect…</Ui> stacks pixel effects on any layer, applied top to bottom after the colour grade and green
          screen. Untick an effect to compare, or press <Ui>×</Ui> to remove it.
        </p>
        <Defs
          rows={[
            [<>Curl noise</>, <>Swirls the picture along a flowing noise field that drifts as the clip plays: heat haze, water, dream sequences. <Ui>Strength</Ui> is how far pixels move, <Ui>Swirl size</Ui> how large the eddies are.</>],
            [<>Contour</>, <>Traces edges as white lines on black. Raise <Ui>Keep picture</Ui> to draw dark outlines over the original instead.</>],
            [<>Glow</>, <>Bright areas bloom into their surroundings.</>],
            [<>Pixelate</>, <>Mosaic blocks. With a tracked mask on a copy of the clip, it hides a face or a number plate.</>],
            [<>Posterize, Sharpen, RGB split</>, <>Flat poster tones; crisper edges; red and blue pulled apart for a glitch look.</>],
            [<>Luma key</>, <>Makes dark areas transparent, for fire, smoke, sparks and light leaks that were shot on black.</>],
          ]}
        />
      </>
    ),
  },
  {
    id: 'studio-audio-clips',
    group: 'Studio (video & audio)',
    title: 'Studio: clip volume, fades and automation',
    desktop: true,
    keywords: 'audio clip gain fade envelope automation volume ducking music voice',
    body: (
      <>
        <p>Select a sound clip on an audio track to see its settings in the Inspector.</p>
        <Defs
          rows={[
            [<>Gain dB</>, <>Makes this clip louder or quieter before it reaches the track's mixer strip (+6 dB is about twice as loud to the ear).</>],
            [<>Fade in / Fade out</>, <>Smooth start and end, in seconds. Use a short fade (0.05 s) on every cut to avoid clicks.</>],
            [<>Volume envelope</>, <>Volume changes over time, drawn as a yellow line on the clip.</>],
          ]}
        />
        <h3>Example: lower the music while someone speaks (ducking)</h3>
        <Steps>
          <li>Select the music clip. Move the playhead to just before the voice starts and click <Ui>Add point</Ui> (0 dB).</li>
          <li>Move half a second later and click <Ui>Add point</Ui> again, then set that point to −15 dB.</li>
          <li>Add a −15 dB point where the voice ends, and a 0 dB point half a second after it.</li>
          <li>Play it. The music dips under the voice and comes back up. Click a point's time to jump to it, or <Ui>×</Ui> to remove it.</li>
        </Steps>
      </>
    ),
  },
  {
    id: 'studio-waveform',
    group: 'Studio (video & audio)',
    title: 'Studio: the waveform editor',
    desktop: true,
    keywords: 'waveform edit cut copy paste silence normalize reverse noise gate noise reduction hiss hum clean',
    body: (
      <>
        <p>
          For detailed sound repair, select a sound clip and click <Ui>Edit waveform…</Ui> in the Inspector. The editor shows the clip's waveform;
          drag across it to select a range (or <Ui>Select all</Ui>), and play it with <Ui>Play selection</Ui>.
        </p>
        <Defs
          rows={[
            [<>Cut · Copy · Paste · Delete</>, <>As in a text editor. Paste goes in at the yellow cursor, or replaces the selection.</>],
            [<>Silence · Insert silence</>, <>Mute the selection (keeping its length), or insert a gap of the given length at the cursor.</>],
            [<>Gain · Normalize (−1 dB)</>, <>Raise or lower the level by a number of dB, or make the loudest peak −1 dB. These work on the selection, or on the whole clip when nothing is selected.</>],
            [<>Fade in · Fade out · Reverse</>, <>Shape or reverse the selection.</>],
            [<>Noise gate</>, <>Silences everything quieter than the threshold (for example −45 dB), which removes background hiss and room sound <i>between</i> words. Set it below the quietest speech.</>],
            [<>Learn noise profile · Reduce noise</>, <>Removes steady noise such as hiss, hum or fans, even <i>under</i> the speech. See below.</>],
          ]}
        />
        <h3>Removing background noise</h3>
        <Steps>
          <li>Find a moment with <b>only</b> the noise (a pause before someone speaks) and select at least half a second of it.</li>
          <li>Click <Ui>Learn noise profile</Ui>.</li>
          <li>Click on the waveform to clear the selection (to clean the whole clip), set the strength (50–70% is a good start) and click <Ui>Reduce noise</Ui>.</li>
          <li>Listen. If voices sound watery or robotic, undo and try a lower strength.</li>
        </Steps>
        <p>
          The editor has its own undo and redo. <Ui>Apply to clip</Ui> saves the result as a new sound for the clip. <b>Your original file is never
          changed</b>, and the Studio undo can go back too.
        </p>
        <Note>If an edit changes the clip's length (cut, delete, insert silence), the sound is unlinked from its video, because they no longer line up.</Note>
      </>
    ),
  },
  {
    id: 'studio-mixer',
    group: 'Studio (video & audio)',
    title: 'Studio: the mixing console',
    desktop: true,
    keywords: 'mixer console fader meter pan mute solo master channel strip level db',
    body: (
      <>
        <p>
          Click <Ui>Mixer</Ui> (top right of the Studio toolbar) to swap the timeline for the mixing console. Each audio track has a channel strip,
          and the <b>Master</b> strip on the right controls the final mix. Changes are heard immediately while the project plays.
        </p>
        <SignalFlow />
        <h3>Using the controls</h3>
        <ul>
          <li>Drag a slider, or click its number and type a value, then press <K>Enter</K>. <K>↑</K> / <K>↓</K> nudge it (<K>Shift</K> for 10 steps), and <K>Esc</K> cancels.</li>
          <li><b>Double-click</b> a slider to reset it (faders reset to 0 dB).</li>
          <li>Tick an effect's name (EQ, Compressor, Delay, Reverb) to switch it on and show its settings.</li>
          <li><Ui>Pan</Ui> places the sound left or right; type <code>L30</code>, <code>R20</code> or <code>C</code>.</li>
          <li><Ui>M</Ui> mutes the track and <Ui>S</Ui> solos it, which is handy for listening to one voice on its own.</li>
        </ul>
        <h3>Reading the meters</h3>
        <p>
          The bar beside each fader shows the level while playing: <b>green</b> is fine, <b>yellow</b> (above −9 dB) is loud, and <b>red</b> (above
          −1 dB) is close to distorting. Aim for speech peaking around −12 to −6 dB on its track, then use the master limiter and loudness target
          for the final level (see <Go to="studio-loudness">loudness</Go>).
        </p>
        <p>Next: <Go to="studio-audio-fx">what each effect does, with starting settings</Go>.</p>
      </>
    ),
  },
  {
    id: 'studio-audio-fx',
    group: 'Studio (video & audio)',
    title: 'Studio: EQ, compressor, delay and reverb',
    desktop: true,
    keywords: 'eq equalizer low cut high cut shelf mid frequency q compressor threshold ratio attack release makeup delay echo feedback reverb decay voice podcast',
    body: (
      <>
        <h3>EQ (tone)</h3>
        <Defs
          rows={[
            [<>Low cut</>, <>Removes rumble below this frequency (traffic, handling noise, air-con). 80–100 Hz for voices; 0 is off.</>],
            [<>Low</>, <>Boosts or cuts the bass (a shelf around 120 Hz). Cut a little if a voice sounds boomy.</>],
            [<>Mid · Mid freq · Mid Q</>, <>Boosts or cuts a band around <Ui>Mid freq</Ui>; <Ui>Mid Q</Ui> sets its width (higher is narrower). Cutting 2–3 dB around 300–500 Hz clears muddiness; a small boost around 3 kHz makes speech clearer.</>],
            [<>High</>, <>Brightness (a shelf around 8 kHz). Add 2–3 dB of “air” to dull recordings.</>],
            [<>High cut</>, <>Removes everything above this frequency, for example hiss; 0 is off.</>],
          ]}
        />
        <h3>Compressor (evens out the volume)</h3>
        <p>The compressor turns down the loud parts, so quiet and loud passages end up closer together; then <Ui>Makeup</Ui> raises everything back up.</p>
        <Defs
          rows={[
            [<>Threshold</>, <>Level above which it starts working. Lower means it works on more of the sound.</>],
            [<>Ratio</>, <>How strongly: 3:1 means 3 dB over the threshold becomes 1 dB. 2–4:1 is natural; 10:1 and up is very heavy.</>],
            [<>Attack · Release</>, <>How fast it reacts (ms) and lets go. A slow attack keeps the punch of drums; a fast one catches peaks.</>],
            [<>Makeup</>, <>Gain added afterwards to restore the level.</>],
          ]}
        />
        <Tip title="Voice starting point:">
          Low cut 90 Hz · Compressor threshold −20 dB, ratio 3:1, attack 10 ms, release 150 ms, makeup +4 dB.
        </Tip>
        <h3>Delay and reverb (space)</h3>
        <Defs
          rows={[
            [<>Delay</>, <><Ui>Time</Ui> between echoes, <Ui>Feedback</Ui> (how many repeats) and <Ui>Mix</Ui> (how loud the echoes are). 300–400 ms with low feedback is a classic slap.</>],
            [<>Reverb</>, <>The sound of a room: <Ui>Decay</Ui> is its size (1 s for a small room, 3 s and up for a hall) and <Ui>Mix</Ui> its amount. Keep voices dry, or below 0.15 mix.</>],
          ]}
        />
      </>
    ),
  },
  {
    id: 'studio-loudness',
    group: 'Studio (video & audio)',
    title: 'Studio: master, limiter and loudness',
    desktop: true,
    keywords: 'master limiter ceiling loudness lufs normalize youtube spotify podcast broadcast measure',
    body: (
      <>
        <Defs
          rows={[
            [<>Master fader</>, <>The overall volume of the mix.</>],
            [<>Limiter · Ceiling</>, <>A safety net that stops peaks from going above the ceiling, so the export never distorts. −1 dB is the usual setting.</>],
            [<>Loudness (export)</>, <>Makes the exported file exactly as loud as the platform expects, measured in LUFS (perceived loudness).</>],
          ]}
        />
        <h3>Choosing a loudness target</h3>
        <Defs
          rows={[
            [<>−14 LUFS</>, <>YouTube, Spotify, TikTok, Instagram and most streaming.</>],
            [<>−16 LUFS</>, <>Podcasts and Apple platforms.</>],
            [<>−23 LUFS · −24 LKFS</>, <>TV and broadcast (Europe EBU R128 · US ATSC A/85).</>],
            [<>Off</>, <>Export the mix as it is.</>],
          ]}
        />
        <p>
          <Ui>Measure loudness</Ui> renders the whole mix and shows its loudness now and after the target and limiter, before you export. The target
          is applied <b>only when exporting</b>; the preview plays the mix as it is.
        </p>
        <Tip>Platforms turn louder uploads down anyway, so matching their target keeps your dynamics instead of having them squashed.</Tip>
      </>
    ),
  },
  {
    id: 'studio-export',
    group: 'Studio (video & audio)',
    title: 'Studio: saving projects and exporting',
    desktop: true,
    keywords: 'save project fstudio export render mp4 webm mov audio mixdown quality resolution frame rate',
    body: (
      <>
        <h3>Save the project (keep editing later)</h3>
        <p>
          <Ui>Save</Ui> (<Keys k="Ctrl+S" />) saves a Studio project, a <code>.fstudio</code> file. The first time, choose where. It holds the
          timeline, effects, keyframes and mix <b>and a copy of every media file you used</b>, so it can be moved to another computer and reopened
          intact. After the first save, auto-save keeps it up to date.
        </p>
        <Note>Because the media is inside, a project is about as large as its media files.</Note>
        <h3>Export the finished video or sound</h3>
        <Steps>
          <li>Click <Ui>Save as / Convert</Ui>.</li>
          <li>Pick a <b>Format</b>: MP4 (plays everywhere), WebM, MOV, MKV or TS for video, or a sound format (MP3, M4A, WAV, FLAC, Ogg, Opus) for an audio-only mixdown. <Ui>Studio project</Ui> saves the project under a new name instead.</li>
          <li>Choose the <Ui>Quality</Ui>, and optionally a smaller <Ui>Resolution</Ui> or another <Ui>Frame rate</Ui>.</li>
          <li>Click <Ui>Export</Ui>. Every frame is rendered with all its effects; you can cancel at any time.</li>
        </Steps>
        <Tip>The export uses the project's loudness target. Check it in Mixer ▸ Master before a final export.</Tip>
      </>
    ),
  },
  {
    id: 'studio-recipes',
    group: 'Studio (video & audio)',
    title: 'Studio: recipes',
    desktop: true,
    keywords: 'recipe how to picture in picture crossfade replace audio music podcast lower third',
    body: (
      <>
        <h3>Picture-in-picture</h3>
        <p>Put the small video on a track above the main one. Set <Ui>Scale %</Ui> to 30, drag it into a corner, and tick <Ui>Drop shadow</Ui>.</p>
        <h3>Cross-dissolve between two shots</h3>
        <p>Put the second shot on the track above the first so they overlap by one second, then give the top clip a <Ui>Fade in</Ui> of 1 s.</p>
        <h3>Replace a video's sound with music</h3>
        <p>Select the video, click <Ui>Unlink</Ui>, select its sound clip and press <K>Delete</K>. Then <Ui>Add media</Ui> with the playhead at the start, choose the music, and trim its end to the video's end.</p>
        <h3>Clean podcast voice</h3>
        <p>
          On each voice: waveform editor ▸ noise reduction (see <Go to="studio-waveform">waveform editor</Go>), then in the Mixer: EQ low cut 90 Hz
          and compressor 3:1 (see <Go to="studio-audio-fx">effects</Go>). Master: limiter on, loudness −16 LUFS. Export as MP3 or M4A.
        </p>
        <h3>Lower-third name title</h3>
        <p>
          Add a <Ui>Colour</Ui> layer, scale it to about 40% and drag it to the lower left. Add a <Ui>Text</Ui> clip on the track above it with the
          name. Give both a 0.3 s fade in and out, and keyframe Position X on both to slide in.
        </p>
      </>
    ),
  },

  // ───────────────────────────── Audio Pro ─────────────────────────────
  {
    id: 'audio-pro',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: overview',
    desktop: true,
    keywords: 'audio pro sound music editor daw multitrack dj mix beats files session tooltip help',
    body: (
      <>
        <p>
          Audio Pro is a workshop for sound and music with four views. <b>Edit</b> works on one file in detail, the <b>Multitrack</b> arranges and
          mixes several files in time, <b>DJ</b> plays up to four tracks live and blends them, and <b>Sounds</b> makes beats, basslines and effects in any
          tempo. Everything you make becomes a file in the <Ui>Files</Ui> list, ready for another view or to save.
        </p>
        <h3>Opening Audio Pro</h3>
        <ul>
          <li>Open a sound file (an MP3 or WAV, for example): it opens in Audio Pro.</li>
          <li>For a video, click <Ui>Audio Pro</Ui> in the status bar to work on its sound.</li>
          <li>Add more files by dropping them on the window, or with <Ui>Add</Ui> above the Files list. A video file adds its sound.</li>
        </ul>
        <h3>The window</h3>
        <Defs
          rows={[
            [<>Views</>, <>The tabs at the top: <Ui>Edit</Ui>, <Ui>Multitrack</Ui>, <Ui>DJ</Ui> and <Ui>Sounds</Ui>. Each view stays as you left it when you switch.</>],
            [<>Files</>, <>Every sound in this session, on the left. Drag one onto a Multitrack track or a DJ deck (a file you play on a deck also goes in the DJ <Go to="audio-pro-dj-library">library</Go>, kept between sessions). <K>F2</K> renames it; <K>Delete</K> removes it from the session (not from your disk). A dot means it changed since it was opened or saved.</>],
            [<>Guide</>, <>The <Ui>Guide</Ui> button (top right) opens the page of this guide for the view you are in.</>],
            [<>Tooltips</>, <>Point at any button, knob or fader to see what it does. Knobs and faders also show their value.</>],
          ]}
        />
        <h3>Knobs and faders</h3>
        <ul>
          <li>Drag a knob up or down to turn it (hold <K>Shift</K> for fine moves), or point at it and use the mouse wheel or the arrow keys.</li>
          <li>Drag a fader along its slot, or click the slot to jump there.</li>
          <li><b>Double-click</b> either to put it back to its starting value.</li>
        </ul>
        <h3>Saving</h3>
        <p>
          <Ui>Save as / Convert</Ui> (<Keys k="Ctrl+Shift+S" />) opens <Ui>Export audio</Ui>: pick which file of the session to save, its name and its
          format. WAV and FLAC keep every detail (FLAC is about half the size); MP3, M4A, AAC, OGG and Opus are much smaller. Bounces, recordings and
          sounds you make are files in the session too, so they are saved the same way.
        </p>
        <h3>Where to start</h3>
        <Defs
          rows={[
            [<>Clean up or shorten one recording</>, <><Go to="audio-pro-edit">Edit</Go></>],
            [<>Layer sounds in time: a beat under a vocal, music under a voice-over</>, <><Go to="audio-pro-multitrack">Multitrack</Go></>],
            [<>Write notes or a wub bassline, open a MIDI file, draw fades and filter sweeps</>, <><Go to="audio-pro-multitrack-notes">Notes, automation and the wobble</Go></>],
            [<>Blend two songs like a DJ</>, <><Go to="audio-pro-dj">DJ: your first mix</Go></>],
            [<>Take the drums or the vocals out of a song</>, <><Go to="audio-pro-dj-stems">DJ stems</Go></>],
            [<>Get a beat, a dubstep wub or a sound effect</>, <><Go to="audio-pro-sounds">Sounds</Go></>],
          ]}
        />
      </>
    ),
  },
  {
    id: 'audio-pro-edit',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: editing a sound file',
    desktop: true,
    keywords: 'edit waveform select selection cut copy paste mix paste delete trim silence fade normalize louder quieter effects eq filter compressor limiter gate noise reduction hiss reverb echo pitch tempo speed reverse mono stereo resample markers analysis loudness lufs peak tempo key spectral zoom',
    body: (
      <>
        <p>
          The Edit view works on one file at a time, the one selected in <Ui>Files</Ui>. Select part of the waveform to cut, copy, paste or delete
          it, or to put an effect on just that part; with nothing selected, effects change the whole file. Every edit can be undone.
        </p>
        <Note>The keyboard shortcuts work once the Edit view has the focus: click the waveform first.</Note>
        <h3>Reading the waveform</h3>
        <Defs
          rows={[
            [<>Yellow line</>, <>The cursor: where playback starts and where pasted sound goes.</>],
            [<>White line</>, <>The playhead, while playing.</>],
            [<>Blue tint</>, <>The selection.</>],
            [<>Red peaks</>, <>The sound is at full scale there and may distort (clipping).</>],
            [<>Flags on the ruler</>, <>Markers (dashed lines).</>],
            [<>Overview</>, <>The strip above the waveform shows the whole file; the bright box is the part on screen. Click or drag it to move there.</>],
          ]}
        />
        <h3>Selecting, listening and moving around</h3>
        <ul>
          <li>Click to place the cursor; drag to select. <K>Shift</K>-click moves the nearer edge of the selection (or selects from the cursor). Double-click or <Keys k="Ctrl+A" /> selects everything; <K>Esc</K> clears it.</li>
          <li><K>Space</K> plays from the cursor, or just the selection. <Ui>Loop</Ui> repeats the selection. Click the waveform while playing to carry on from there.</li>
          <li>The mouse wheel scrolls; <K>Ctrl</K> + wheel zooms around the pointer; <K>+</K> and <K>−</K> zoom, and <Ui>Zoom to selection</Ui> fills the view with it. Zoomed right in, each sample is a dot.</li>
          <li><K>Home</K> and <K>End</K> go to the start and the end. The spectral view shows pitch over time instead: low sounds at the bottom, brighter is louder.</li>
        </ul>
        <h3>Editing</h3>
        <Defs
          rows={[
            [<>Cut · Copy · Paste</>, <><Keys k="Ctrl+X" />, <Keys k="Ctrl+C" />, <Keys k="Ctrl+V" />. Paste inserts at the cursor or replaces the selection; the clipboard also works between files.</>],
            [<>Mix paste</>, <><Keys k="Ctrl+Shift+V" /> lays the clipboard over the sound from the cursor, without changing the length: for example a sound effect on top of music.</>],
            [<>Delete · Trim</>, <><K>Delete</K> removes the selection; <Ui>Trim to selection</Ui> (<Keys k="Ctrl+T" />) keeps only the selection.</>],
            [<>Silence</>, <>Makes the selection silent, keeping its length.</>],
            [<>Snap to zero crossings</>, <>The magnet (on to start with) moves the edges of cuts and pastes to where the wave crosses zero, so the joins do not click.</>],
            [<>Process</>, <>Reverse, invert polarity and remove DC offset; convert to mono or stereo and swap left and right; resample to another sample rate (the pitch and length stay the same).</>],
            [<>Undo · Redo</>, <><Keys k="Ctrl+Z" /> and <Keys k="Ctrl+Y" />. Every edit is one step; point at the buttons to see which.</>],
          ]}
        />
        <h3>Effects</h3>
        <p>
          In the <Ui>Effects</Ui> tab, pick an effect and set it. <Ui>Preview</Ui> plays the first seconds with the effect, and you hear changes as you
          make them; <Ui>Apply</Ui> puts it on the selection, or on the whole file if nothing is selected. <Ui>Reset</Ui> brings back its starting
          settings. Point at any setting to see what it does.
        </p>
        <Defs
          rows={[
            [<>Amplitude</>, <><Ui>Amplify</Ui> (louder or quieter by a number of dB), <Ui>Normalize</Ui> (the loudest peak, or the average loudness, reaches the level you pick), <Ui>Fade in</Ui> and <Ui>Fade out</Ui>.</>],
            [<>EQ &amp; filters</>, <><Ui>Parametric EQ</Ui> shapes the tone, with a curve to show it; <Ui>Filter</Ui> keeps only the lows, the highs or a band, or cuts out one note (notch).</>],
            [<>Dynamics</>, <><Ui>Compressor</Ui> evens out the level, <Ui>Limiter</Ui> stops peaks going over a ceiling, <Ui>Noise gate</Ui> silences the quiet gaps.</>],
            [<>Restoration</>, <><Ui>Noise reduction</Ui> removes steady hiss or hum. It needs a noise print first: see the recipe below.</>],
            [<>Reverb &amp; delay</>, <>The sound of a room, and echoes.</>],
            [<>Modulation</>, <>Chorus, flanger and tremolo (movement), saturation (warmth and grit), and stereo width and pan.</>],
            [<>Time &amp; pitch</>, <><Ui>Pitch shift</Ui> (higher or lower, same length), <Ui>Change tempo</Ui> (faster or slower, same pitch, or to a target BPM) and <Ui>Change speed</Ui> (both at once, like a record).</>],
            [<>Generate</>, <><Ui>Tone, noise or silence…</Ui> inserts a test tone, noise or silence at the cursor.</>],
          ]}
        />
        <h3>Analysis and markers</h3>
        <p>
          <Ui>Analyze</Ui> (in the <Ui>Analysis</Ui> tab) measures the loudness in LUFS, the peaks and any clipping, and for the whole file also the
          tempo and the key. Streaming services aim for about −14 LUFS with peaks no higher than −1 dBTP. <K>M</K> adds a marker at the cursor (or
          where it is playing); in the <Ui>Markers</Ui> tab, click a marker's time to jump there or type to rename it. WAV files keep markers as cue
          points.
        </p>
        <h3>Recipes</h3>
        <Defs
          rows={[
            [<>Remove the silence at the start</>, <>Click the waveform and press <K>Home</K>. Zoom in until you see where the sound begins, <K>Shift</K>-click just before it, and press <K>Delete</K>.</>],
            [<>Make it louder</>, <>With nothing selected: <Ui>Effects ▸ Normalize</Ui>, Peak, −1 dB, <Ui>Apply</Ui>. For streaming, normalize to Loudness −14 instead, then use the <Ui>Limiter</Ui> with a ceiling of −1.</>],
            [<>Cut out a part</>, <>Drag across it, press <K>Space</K> to check, then <K>Delete</K>. To move it instead: <Keys k="Ctrl+X" />, click the new spot, <Keys k="Ctrl+V" />.</>],
            [<>Remove hiss</>, <>Select a pause with only noise in it (at least 0.1 s), open <Ui>Noise reduction</Ui> and press <Ui>Capture noise print</Ui>. Click the waveform to clear the selection, <Ui>Preview</Ui>, adjust, and <Ui>Apply</Ui>.</>],
            [<>Fade out the ending</>, <>Select from where the fade should start to the end of the file, then <Ui>Effects ▸ Fade out ▸ Apply</Ui>.</>],
          ]}
        />
      </>
    ),
  },
  {
    id: 'audio-pro-multitrack',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: arranging on the multitrack',
    desktop: true,
    keywords: 'multitrack arrange clip track timeline snap snapping grid magnet playhead place precisely exact position nudge move start time trim fade split duplicate bounce bpm bar beat tempo add track instrument track',
    body: (
      <>
        <p>
          The Multitrack plays several files at once, each on its own track, so you can line them up in time: a beat under a vocal, music under a
          voice-over, or a song built from parts. Your files are never changed; when the mix sounds right, <Ui>Bounce</Ui> turns it into one new file.
        </p>
        <p>
          It can also play notes you write on built-in instruments (a dubstep wub bass, drums, synths), open MIDI files, and change any track over
          time with automation lanes and a beat-synced wobble: see <Go to="audio-pro-multitrack-notes">notes, automation and the wobble</Go>.
        </p>
        <h3>Your first arrangement</h3>
        <Steps>
          <li>Drag a file from <Ui>Files</Ui> (or straight from your desktop) onto a track, or onto the space below the last track for a new one; several files dropped at once each get a track. The first file sets the session tempo (<Ui>BPM</Ui>), so the numbered bars on the ruler match its beat.</li>
          <li>Press <K>Space</K> to play and stop. The white line is the <b>playhead</b>, where playback starts: click the ruler or an empty part of a track to move it.</li>
          <li>Drag a clip to move it in time, or up and down onto another track. Drag its left or right edge to trim it, and the small handles at its top corners to fade it in or out.</li>
          <li>Set each track's level and sound in the mixer under the tracks (see <Go to="audio-pro-mixer">the mixer</Go>).</li>
          <li>Click <Ui>Bounce</Ui>: the whole mix becomes a new file in Files, ready to edit, play on a DJ deck or save.</li>
        </Steps>
        <h3>Placing a clip exactly where you want it</h3>
        <p>
          The numbered lines on the ruler are <b>bars</b>; the faint lines between them are <b>beats</b>. While snapping is on (the magnet button), a
          clip you drag lands on the grid, but it also sticks to the playhead and to the start or end of other clips as it comes near them, even
          between grid lines. While you drag, a yellow label shows the exact start time and bar, and a dashed line shows what the clip stuck to.
        </p>
        <Defs
          rows={[
            [<>Line it up with a spot in another track</>, <>Put the playhead on the spot (click the ruler, then fine-tune with <K>←</K> / <K>→</K> while no clip is selected). Drag the clip close to it and it snaps on, or select the clip and press <K>P</K> (<Ui>Move to playhead</Ui>).</>],
            [<>A finer grid</>, <>The list next to the magnet sets the grid: <Ui>Bar</Ui>, <Ui>Beat</Ui>, or ½, ¼, ⅛ or 1/16 of a beat. Zoom in for more detail with the zoom buttons or <K>Ctrl</K> + mouse wheel.</>],
            [<>Anywhere at all</>, <>Hold <K>Alt</K> while you drag or drop to place a clip freely, or click the magnet to turn snapping off.</>],
            [<>To the millisecond</>, <>Select the clip and type a time in <Ui>Start</Ui> in the toolbar, such as <code>1:23.456</code> or <code>83.456</code> (seconds), then press <K>Enter</K>. <K>Esc</K> cancels.</>],
            [<>Nudging</>, <><K>←</K> / <K>→</K> move the selected clip to the previous or next grid line (10 ms steps with snapping off). <Keys k="Shift+←" /> / <Keys k="Shift+→" /> move it a bar, <Keys k="Alt+←" /> / <Keys k="Alt+→" /> 1 ms.</>],
          ]}
        />
        <Tip>Every move, trim and nudge can be undone with <Keys k="Ctrl+Z" />.</Tip>
        <h3>Editing clips and tracks</h3>
        <Defs
          rows={[
            [<>Select</>, <>Click a clip. Its <Ui>Start</Ui> and <Ui>Gain</Ui> appear in the toolbar.</>],
            [<>Split (S)</>, <>Cuts the selected clip in two at the playhead (with no clip selected, every clip under the playhead), so the parts can be moved, faded or deleted separately.</>],
            [<>Duplicate (Ctrl+D)</>, <>Puts a copy right after the clip, for example to repeat a beat.</>],
            [<>Delete (Del)</>, <>Removes the clip from the track; its file stays in Files.</>],
            [<>Gain</>, <>Makes one clip louder or quieter, in dB, without moving the track's fader.</>],
            [<>Tracks</>, <>Click a track's name to rename it. <Ui>M</Ui> mutes it, <Ui>S</Ui> solos it (you hear only the soloed tracks) and the bin removes it. <Ui>+ Add track</Ui> (under the names, always in view) adds an <b>audio track</b> for files or an <b>instrument track</b> for notes.</>],
          ]}
        />
        <h3>Tempo and bars</h3>
        <p>
          <Ui>BPM</Ui> and the time signature (<Ui>4/4</Ui> and so on) set where bars and beats fall. Changing them moves the grid, not your clips. If
          the bars do not match the music, type the song's tempo in BPM.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-multitrack-notes',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: notes, automation and the wobble',
    desktop: true,
    keywords: 'piano roll notes midi instrument synth synthesizer wub bass sub bass 808 saw lead pluck pad drum kit drums velocity quantize transpose octave import mid midi file automation lane envelope volume fade pan low-pass high-pass filter sweep wobble wub lfo dubstep rate depth cutoff resonance drive pencil draw curve vst plugin serum vital',
    body: (
      <>
        <p>
          Besides audio files, the Multitrack plays <b>notes</b> on built-in instruments, and any track can change over time with{' '}
          <b>automation lanes</b> and pulse with a <b>wobble</b> (the dubstep "wub"). All of it plays, undoes (<Keys k="Ctrl+Z" />) and bounces with the
          rest of the mix.
        </p>
        <h3>Write a bassline in a minute</h3>
        <Steps>
          <li>Open <Ui>+ Add track</Ui> under the track names and pick <Ui>Wub bass</Ui>. A new instrument track appears with an empty four-bar note clip at the playhead, open in the <b>piano roll</b> at the bottom.</li>
          <li>Click in the grid to draw a note; drag to the right to make it longer. Each row is a key (C4 is middle C), and notes snap to the <Ui>Grid</Ui>.</li>
          <li>Press <Ui>Play clip</Ui> to loop the clip on its own while you edit, or <K>Space</K> to play the whole arrangement.</li>
          <li>Shape the sound with the settings on the left of the piano roll; for the Wub bass, <Ui>Wobble</Ui> sets how fast it wubs.</li>
        </Steps>
        <Tip>After an edit, a clip takes a moment to turn into sound (the toolbar shows <Ui>Preparing notes…</Ui>); until then it plays its previous version.</Tip>
        <h3>The instruments</h3>
        <Defs
          rows={[
            [<>Wub bass</>, <>The dubstep wobble bass: a growling synth whose filter opens and closes in time with the beat. One note at a time.</>],
            [<>Sub bass</>, <>A deep, clean bass you feel more than hear, for the low end under a drop. One note at a time.</>],
            [<>Saw lead</>, <>A bright, wide lead for melodies and hooks that cut through a mix.</>],
            [<>Pluck</>, <>A short, bright plucked sound for arpeggios, chords and bouncy melodies.</>],
            [<>Pad</>, <>A soft, slowly swelling chord sound with reverb, for breakdowns and intros.</>],
            [<>Drum kit</>, <>A drum machine played by notes; the keys show the drum names (C1 kick, D1 snare, F♯1 closed hat). Choose <Ui>Heavy</Ui>, <Ui>808</Ui>, <Ui>909</Ui> or <Ui>Lo-fi</Ui>. Only the named keys make a sound.</>],
          ]}
        />
        <p>The <Ui>Instrument</Ui> menu, in the track's header or the piano roll, switches a track to another instrument (its settings start fresh).</p>
        <h3>The piano roll</h3>
        <Defs
          rows={[
            [<>Open a clip</>, <>Double-click a note clip (it gets a mint outline); while the piano roll is open, one click switches to another note clip. <Ui>Piano roll</Ui> in the toolbar shows or hides it, in the space the mixer uses.</>],
            [<>Draw and delete</>, <>Click an empty spot to draw a note, dragging right to make it longer (hold <K>Alt</K> to place it off the grid). Double-click or right-click a note to delete it.</>],
            [<>Move and resize</>, <>Drag a note to move it; up and down changes its pitch, and you hear it. Drag its right end to make it longer or shorter.</>],
            [<>Select</>, <>Shift-click notes, or Shift- or Ctrl-drag across an empty spot to select a box; <Keys k="Ctrl+A" /> selects all, <Keys k="Ctrl+D" /> duplicates the selection.</>],
            [<>Grid · Quantize</>, <><Ui>Grid</Ui> sets the snap step, from a bar to 1/32, with triplets. <Ui>Quantize</Ui> (<K>Q</K>) moves the selected notes, or all of them, onto the grid; <Keys k="Shift+Q" /> also evens out their lengths.</>],
            [<>Transpose</>, <><Ui>−Oct</Ui> <Ui>−1</Ui> <Ui>+1</Ui> <Ui>+Oct</Ui>, or <K>↑</K> / <K>↓</K> (<K>Shift</K>: an octave), move the selected notes, or all of them, up or down.</>],
            [<>Velocity</>, <>How hard a note is played, 1–127. The <Ui>Velocity</Ui> box sets the selected notes and new ones; drag a bar in the strip under the grid to change one note.</>],
            [<>Clip length</>, <>The lighter part of the ruler is what the clip plays. Notes drawn past the end make the clip longer; drag the clip's right edge on its track for more room.</>],
            [<>Save .mid</>, <>Saves the notes the clip plays as a MIDI file at the session's tempo, to finish them in another music program (for example one that hosts plugins such as Serum or Vital).</>],
            [<>Scroll and zoom</>, <>Mouse wheel: up and down. <K>Shift</K> + wheel: left and right. <K>Ctrl</K> + wheel or the zoom buttons: zoom.</>],
          ]}
        />
        <p>Note clips move, trim, fade, split, duplicate and nudge like audio clips, but only between instrument tracks.</p>
        <h3>MIDI files</h3>
        <p>
          <Ui>MIDI</Ui> in the toolbar (or dropping a <code>.mid</code> file on the tracks) brings in the parts of a song from another program or a MIDI
          download. Each part becomes an instrument track named after it, with the instrument guessed from the part (channel 10 gets the Drum kit).
          An empty session takes the file's tempo and time signature; otherwise the session keeps its tempo and the parts start at the drop point or
          the playhead. Tempo changes in the file are followed, so every note plays when it should. One <Keys k="Ctrl+Z" /> undoes the whole import.
        </p>
        <h3>Automation: fades and sweeps drawn over time</h3>
        <Steps>
          <li>Click the curve button in a track's header (<Ui>Automation lanes</Ui>). A <b>Volume</b> lane opens under the track; <Ui>+ Add lane</Ui> adds <Ui>Pan</Ui>, <Ui>Low-pass</Ui>, <Ui>High-pass</Ui>, <Ui>Wobble rate</Ui> and <Ui>Wobble depth</Ui>.</li>
          <li>Click in a lane to add points: the line through them is what the track does over time. Drag a point to move it; a label shows its bar and value.</li>
          <li>To draw a curve in one stroke, turn on the lane's pencil or hold <K>Ctrl</K> while you drag.</li>
        </Steps>
        <Defs
          rows={[
            [<>Volume</>, <>Rides on top of the track's fader: the line near 80% is the fader's level, the top is +6 dB and the bottom silence. Draw it down at the end for a fade-out.</>],
            [<>Pan</>, <>Bottom is left, top is right.</>],
            [<>Low-pass</>, <>Cuts the highs as it goes down (the top is fully open). Draw it down and back up for a sweep into a drop.</>],
            [<>High-pass</>, <>Cuts the lows as it goes up (the bottom is off), to thin a track out before a drop.</>],
            [<>Wobble rate · depth</>, <>Change the wobble's speed (from 1/1 at the bottom to 1/32 at the top) and strength over time, such as faster wubs in the drop. Adding one turns the wobble on.</>],
            [<>Editing points</>, <>Drag across an empty spot to select a box (<K>Shift</K> adds to it). <K>Delete</K> removes the selection; double-click or right-click deletes one point. <K>↑</K> / <K>↓</K> change the value, <K>←</K> / <K>→</K> move by a grid step. The eraser clears the lane; × removes it.</>],
          ]}
        />
        <p>While a lane has points it is in charge: the matching knob (Pan, Low cut, or the wobble's Rate and Depth) is greyed out until you clear the lane.</p>
        <h3>The wobble: a dubstep wub on any track</h3>
        <p>The wave button in a track's header opens <Ui>Wobble</Ui>: a filter that opens and closes in time with the beat, on any track, even a guitar or a vocal.</p>
        <Defs
          rows={[
            [<>On</>, <>Turns it on; the wave button lights up.</>],
            [<>Rate</>, <>How often it wubs, as a note length: 1/4 is one wub a beat, 1/8 two, 1/16 four; T is a triplet. The panel shows how many wubs a second that makes at the session's tempo.</>],
            [<>Shape</>, <><Ui>Smooth</Ui> glides open and shut (the classic wub), <Ui>Triangle</Ui> turns sharper, <Ui>Opening</Ui> snaps open and closes steadily ("yow"), <Ui>Choppy</Ui> switches on and off like a gate.</>],
            [<>Depth · Cutoff · Resonance · Drive</>, <>How far the filter moves, its lowest point, how much it whistles at the cutoff, and how much grit it adds.</>],
            [<>Rate lane · Depth lane</>, <>Add automation lanes to change the rate or the depth over time.</>],
          ]}
        />
        <h3>Plugins (VST)</h3>
        <p>
          Third-party plugins such as Serum or Vital can't be loaded: they are native programs that need a plugin host, which this app does not have.
          To use one, save your notes with <Ui>.mid</Ui> in the piano roll, play them through the plugin in a program that hosts it, and add the audio it makes here. The built-in instruments and the
          wobble cover the classic dubstep sounds.
        </p>
        <h3>Good to know</h3>
        <ul>
          <li>Changing the BPM keeps note clips on their bars and beats; audio clips and automation points keep their place in seconds.</li>
          <li>A MIDI file that changes tempo keeps every note's timing, laid on a grid at its first tempo; the session itself has one tempo.</li>
          <li><Ui>Play clip</Ui> plays the bare instrument, without the track's mixer, automation or wobble; <K>Space</K> plays everything.</li>
          <li>Notes ring on past the end of their clip unless the clip has a fade-out.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'audio-pro-mixer',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: the multitrack mixer',
    desktop: true,
    keywords: 'mixer channel strip fader knob trim low cut eq high mid low compressor comp reverb delay echo send pan master limiter meter level db',
    body: (
      <>
        <p>
          The mixer sits under the tracks; the <Ui>Mixer</Ui> button at the top right shows or hides it (the piano roll uses the same space). Each
          track has a <b>channel strip</b>, and the <b>Master</b> strip on the right sets the whole mix. You hear every change straight away while it
          plays. On a short window the faders get shorter, so the tracks and the mixer fit without scrolling.
        </p>
        <h3>A track's strip, from top to bottom</h3>
        <Defs
          rows={[
            [<>Trim</>, <>The track's level before anything else. Turn a quiet or loud file up or down to match the others.</>],
            [<>Low cut</>, <>Removes rumble below the frequency you set. 80–120 Hz cleans up voices and most instruments; leave it off for bass and kick drums.</>],
            [<>High · Mid · Low</>, <>The EQ (tone): treble and air, the body of voices and instruments, and bass. Cut a little to make room for another track; boost a little to bring one forward.</>],
            [<>Comp</>, <>A compressor: evens out loud and quiet moments so the track sits steadily in the mix. 20–40 is gentle.</>],
            [<>Reverb · Delay</>, <>How much of the track goes into the shared reverb (a room or hall) and the shared echo (timed to the tempo). Their size, time and repeats are set on the Master strip.</>],
            [<>Pan</>, <>Places the track between the left and right speakers. Greyed out while the track has a Pan automation lane with points (the lane is in charge); likewise Low cut with a High-pass lane.</>],
            [<>Fader and meter</>, <>The track's volume (0 dB leaves it as it is) and its level while playing. A Volume automation lane rides on top of it.</>],
            [<>M · S</>, <>Mute and solo, the same as beside the track's name.</>],
          ]}
        />
        <h3>Master</h3>
        <Defs
          rows={[
            [<>Rev size</>, <>How long the reverb rings: short is a small room, long a big hall.</>],
            [<>Dly time · Feedback</>, <>The time between echoes (in beats) and how many times they repeat.</>],
            [<>Limiter −1 dB</>, <>Keeps the mix from going over −1 dB, so loud moments do not distort. Leave it on.</>],
            [<>Master fader</>, <>The level of the whole mix, and of a bounce.</>],
          ]}
        />
        <h3>Reading the meters</h3>
        <p>
          Each meter shows the level while playing: <b>green</b> is fine, <b>yellow</b> is loud and <b>red</b> is close to distorting. Keep the loudest
          moments of each track in the green or low yellow and let the master limiter catch the peaks.
        </p>
        <Tip title="A beat under a vocal:">
          Vocal: Low cut 100 Hz, Comp 30, Reverb 15%. Beat: Mid −3 dB to make room for the voice. Then balance the two faders until the words are
          clear over the beat.
        </Tip>
      </>
    ),
  },
  {
    id: 'audio-pro-dj',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ, your first mix',
    desktop: true,
    keywords: 'dj decks mix blend beatmatch beat match sync tempo bpm crossfader upfader channel fader play all decks at once same time quantize transition first mix four decks 4 decks master',
    body: (
      <>
        <p>
          The DJ view has two or four decks: <b>A</b> (and <b>C</b> under it) on the left, <b>B</b> (and <b>D</b>) on the right, with the mixer
          between them. Below them, a drawer holds the beat player and sample pads, or your track library. Everything fits on one screen, so
          nothing needs scrolling. While one track plays you get the next one ready on another deck and blend into it, so the music never stops.
        </p>
        <Steps>
          <li>Load a track on each deck: pick it in the deck's list, drag it from Files (or from your desktop) onto the deck, or open <Ui>Library</Ui> in the drawer and drag a track from there. Its beat grid, key and stems are worked out as it loads.</li>
          <li>Play deck A with its ▶ button (or <K>Q</K>). Bring A's channel fader up and B's down (or slide the crossfader to <b>A</b>).</li>
          <li>On deck B press <Ui>Sync</Ui> (or <K>I</K>). Deck A is the <b>Master</b> (its crown is lit): B takes its tempo and stays on its beat, even when A's band speeds up or slows down.</li>
          <li>Start B on the beat: press its ▶ (or <K>P</K>). With <Ui>Quantize</Ui> on (it is, to start with) B waits for A's next beat and starts in time with it; its play button blinks while it waits.</li>
          <li>Blend: turn B's <Ui>Low</Ui> knob all the way down so the two basslines do not clash, and bring B's channel fader up. Then turn A's Low down and B's Low back up, and take A's fader down.</li>
          <li>Stop A, load the next track on it, and do the same from B to A.</li>
        </Steps>
        <Tip title="Start B at its best moment:">
          Before the mix, play B (its fader down, so nobody hears it) and press an empty hot-cue pad where you want to come in, for example the first
          beat of the chorus. In the mix, press that pad: B jumps there and keeps the beat.
        </Tip>
        <h3>Two decks or four</h3>
        <p>
          <Ui>2 decks</Ui> / <Ui>4 decks</Ui> at the top left switches between them. With four, decks C and D sit under A and B, and their
          channels are on the outside of the mixer (C A | master | B D), so each channel strip is next to its deck. Four decks let you run a vocal, a
          drop and the next track at the same time. Going back to two decks stops C and D (they keep their tracks).
        </p>
        <h3>Playing every deck at once</h3>
        <p>
          <Ui>All</Ui> in the middle of the mixer (or <K>Space</K>) starts every loaded deck at exactly the same moment, each from where it is. If one
          deck is already playing, the others join on its beat (when Quantize or Sync is on). Press it again to stop them all.
        </p>
        <h3>Reading the screen</h3>
        <Defs
          rows={[
            [<>Scrolling waveforms</>, <>At the top, each deck around its play head (the red line), in the deck's colour. Blue is bass, orange the mids and white the highs; the white lines are beats and the tall ones start a bar. When decks are in time, their beat lines move together. While a deck slips, a dashed line shows where the track will carry on.</>],
            [<>Moving a stopped track by hand</>, <>Drag a stopped deck's waveform left or right to move through the track to an exact spot (hold <K>Shift</K> for fine moves). <Ui>4s</Ui> to <Ui>32s</Ui> zoom the waveforms.</>],
            [<>Overview</>, <>Under each deck's title, the whole track: click to jump anywhere. Coloured ticks are hot cues.</>],
            [<>BPM and key</>, <>The tempo now, with the tempo fader's change in % (<b>live</b> means the track has a live beat grid, so its tempo moves with the band), and the musical key in Camelot notation. The key turns <b>green</b> when it sounds good with the Master deck's key and <b>orange</b> when it may clash.</>],
            [<>Master (crown)</>, <>The deck that decks with Sync on follow.</>],
          ]}
        />
        <p>
          Next: <Go to="audio-pro-dj-controls">every deck and mixer control</Go>, <Go to="audio-pro-dj-stems">stems, live beat grids and sync</Go>,{' '}
          <Go to="audio-pro-pads">the beat player and sample pads</Go>, <Go to="audio-pro-dj-library">the track library</Go> and{' '}
          <Go to="audio-pro-dj-mapping">keyboard, MIDI controllers and touch screens</Go>.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-dj-controls',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ decks and mixer, control by control',
    desktop: true,
    keywords: 'hot cue cue point loop roll slicer beat jump pitch play pad mode slip reverse censor quantize sync master key lock keylock key shift match tempo fader range nudge pitch bend jog wheel scratch eq kill filter fx echo reverb headphones pfl split cue mix crossfader curve upfader channel fader record rec master eject grid',
    body: (
      <>
        <h3>On each deck</h3>
        <Defs
          rows={[
            [<>Track list · Eject</>, <>Puts a track from Files on the deck (or drop one from Files or the Library), or takes it off. It stays in Files and in the library.</>],
            [<>Master</>, <>Makes this deck the one Sync follows. See <Go to="audio-pro-dj-stems">sync</Go>.</>],
            [<>▶ Play / pause</>, <>Started while another deck plays, it waits for the beat when Quantize or Sync is on, and blinks while it waits; press again to cancel.</>],
            [<>CUE</>, <>While stopped, it makes where the deck is the cue point. While playing, it jumps back to the cue point and stops there, ready to start again. To mark a spot while playing, use a hot cue.</>],
            [<>Rev (hold)</>, <>Plays the deck backwards while you hold it. With Slip on, the track carries on where it would have been when you let go: the radio "censor" effect.</>],
            [<>Slip</>, <>With Slip on, scratches, loops, loop rolls, slices, reverse and held hot cues play <i>over</i> the track: underneath, it carries on silently, and when they end the deck jumps to where it would have been, still on the beat.</>],
            [<>Pad modes</>, <>The eight pads do one of five things, picked with the buttons above them:<br /><Ui>Hot cue</Ui>: eight saved spots. An empty (dashed) pad saves where the deck is; a saved one shows its time and jumps there. <K>Alt</K>-click saves the current spot over it, <K>Shift</K>-click or right-click clears it.<br /><Ui>Roll</Ui>: hold a pad to repeat 1/16 of a beat up to 8 beats, a stutter; let go and the track carries on, on the beat.<br /><Ui>Slicer</Ui>: the 8 beats (two bars) around the play head are cut into 8 slices. Hold a pad to repeat its slice; tap several to rearrange the beat. The lit pad is the slice playing now.<br /><Ui>Beat jump</Ui>: jump back (left pads) or forward (right pads) by 1, 4, 8 or 16 beats without losing the beat; a loop moves with it.<br /><Ui>Pitch play</Ui>: each pad plays the chosen hot cue at another pitch, like a keyboard, at the same tempo. Pick the range (up, middle, down) and the hot cue next to the modes.</>],
            [<>Loops</>, <><Ui>1</Ui> to <Ui>16</Ui> repeat that many beats until you press the button again; <Ui>½</Ui> and <Ui>×2</Ui> halve or double a running loop. With Slip on, leaving the loop goes back to where the track would have been.</>],
            [<>Sync</>, <>Takes the Master deck's tempo, moves onto its beat and keeps following it, through tempo changes on either side, until you move this deck's tempo fader or press Sync again.</>],
            [<>Lock (key lock)</>, <>Keeps the pitch when you change the tempo, so voices do not sound higher or lower. Off, the deck behaves like a record: faster also sounds higher.</>],
            [<>Key − / + · Match</>, <>Moves the deck's key down or up a semitone without changing its tempo (click the number to reset it). <Ui>Match</Ui> picks the smallest shift that makes it sound good with the Master deck's key.</>],
            [<>Grid</>, <>Beat grid fixes: <Ui>Live grid</Ui> on or off, make the beat under the play head the start of a bar, halve or double a tempo that was found at double or half speed, and move the grid a little earlier or later.</>],
            [<>Vox · Drums · Bass · Inst</>, <>The track's stems: press one to mute or bring it back, <K>Shift</K>-click to hear only that one. See <Go to="audio-pro-dj-stems">stems</Go>.</>],
            [<>Tempo fader and range</>, <>Speeds the track up or slows it down. The list above it sets the range: ±8% for fine control, ±16% or ±50% for bigger changes. Double-click to go back to the original tempo.</>],
            [<>Nudge − / + (hold)</>, <>Slows the deck down or speeds it up a little while you hold it, to bring its beat back in line by ear.</>],
            [<>Jog wheel</>, <>Drag the centre to scratch (or to move through a stopped track); drag the rim while it plays to speed it up or slow it down for a moment. With four decks on a small screen the decks are too short for it, so it is hidden: nudge with the arrows under the tempo fader, or use a controller's jog wheel (it still works).</>],
          ]}
        />
        <h3>Quantize</h3>
        <p>
          <Ui>Quantize</Ui> (in the bar at the top) makes cue points, hot cues and loops land on the beat grid, in steps of 1, ½ or ¼ beat; jumps keep
          the beat (they land on the cue at the same place in the beat as the deck was); and a deck you start while another plays waits for the beat.
          Set it to <Ui>Off</Ui> to do everything exactly where and when you press. To do one thing exactly without turning it off, hold <K>Alt</K>:{' '}
          <K>Alt</K>-click a hot cue or CUE, or press <Keys k="Alt+1" />, <Keys k="Alt+W" /> and so on.
        </p>
        <h3>The mixer</h3>
        <Defs
          rows={[
            [<>Trim</>, <>The deck's input level. Use it to make the tracks equally loud before you blend (watch the meters).</>],
            [<>High · Mid · Low</>, <>The EQ. All the way left removes that part of the sound (a "kill"); right boosts it a little. Low is the bass and kick, Mid the vocals, guitars and synths, High the hi-hats and air.</>],
            [<>Filter</>, <>One knob: left makes the sound muffled (only bass left), right makes it thin (no bass), the centre is off. Great for build-ups and smooth changes.</>],
            [<>FX</>, <>Pick <Ui>Echo</Ui> (repeats in time with the beat; choose ¼ to 2 beats) or <Ui>Verb</Ui> (a big room), then turn up the <Ui>FX</Ui> knob.</>],
            [<>Headphones button</>, <>Sends the deck to your headphones, to get it ready before the audience hears it. Set up where your headphones are with the headphone setup button in the middle (see below).</>],
            [<>A · • · B</>, <>Which side of the crossfader the deck is on. <b>•</b> (thru) leaves it out of the crossfader: only its channel fader sets its level. To start with, A and C are on the left, B and D on the right.</>],
            [<>Channel fader</>, <>The deck's volume in the mix (the "upfader"), with its meter. Most blends are done with these.</>],
            [<>Master · All · Rec</>, <><Ui>Master</Ui> sets the overall level; keep the master meters out of the red. <Ui>All</Ui> plays or stops every deck together. <Ui>Rec</Ui> records what you hear; press it again to stop, and the recording is added to Files.</>],
            [<>Cue mix · Phones</>, <>What your headphones play: all the way left only the decks whose headphone button is on, all the way right the main mix, in between both. <Ui>Phones</Ui> is their volume.</>],
            [<>Headphone setup</>, <><Ui>Off</Ui>; <Ui>Split (one output)</Ui>: the main mix in mono on the left, the headphones in mono on the right, for a split cable; <Ui>Outputs 3–4</Ui> (a sound card or DJ controller with four outputs: speakers in full stereo on 1–2, headphones in full stereo on 3–4); or <Ui>Another device</Ui> (a second sound card or a USB / Bluetooth headset, a little behind the main mix). <Ui>Main output</Ui> picks the sound card for the speakers.</>],
            [<>Crossfader and curve</>, <>Blends the A side and the B side. <Ui>Smooth</Ui> keeps the loudness even through a long blend, <Ui>Linear</Ui> is a plain fade and <Ui>Cut</Ui> switches as soon as you move it off the edge, for scratching and sharp cuts on a drop. <K>←</K> / <K>→</K> move it.</>],
          ]}
        />
        <p>
          Keys for everything are listed in <Go to="shortcuts">Keyboard shortcuts</Go>, and you can change them (or map a MIDI controller) with{' '}
          <Ui>Controls</Ui>: see <Go to="audio-pro-dj-mapping">keyboard, MIDI controllers and touch screens</Go>.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-dj-stems',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ stems, live beat grids and sync',
    desktop: true,
    keywords: 'stems stem separation vocals acapella instrumental drums bass mute solo split live beat grid dynamic beatgrid tempo changes drummer rock metal punk band drift sync master phase key shift harmonic mixing camelot match',
    body: (
      <>
        <h3>Stems: vocals, drums, bass and instruments</h3>
        <p>
          Every track on a deck can be split into four <b>stems</b>: the vocals, the drums, the bass and the rest (guitars, keys, synths). The{' '}
          <Ui>Vox</Ui> <Ui>Drums</Ui> <Ui>Bass</Ui> <Ui>Inst</Ui> buttons on the deck mute a stem or bring it back; <K>Shift</K>-click one to hear only
          it (again to hear them all). With every stem on, the deck plays the original track exactly.
        </p>
        <ul>
          <li>The split happens on your computer, in the background, while the track plays: about two seconds per minute of music, from the start of the track onwards. Until a part is split it plays whole; the buttons have a dashed edge and show how far it has got.</li>
          <li><Ui>Stems on load</Ui> (in the bar at the top) splits each track as it loads. Turn it off to split a track only when you first press one of its stem buttons. Stems take extra memory, about one and a half times the track's own.</li>
          <li>It works by listening to the sound (what is in the middle of the stereo picture, what is a hit and what is a note, what is low), not with a downloaded AI model, so it is quick but leaks more than AI separators. It is strongest on studio mixes with the voice in the middle.</li>
        </ul>
        <Defs
          rows={[
            [<>Muting is turning down</>, <>A muted stem drops a lot, not to silence: drums by about 7–8 dB, vocals by about 14 dB. Under another track's drums and bass that is usually enough.</>],
            [<>Kick and bass</>, <>They share the lowest notes, so about a quarter of the kick lands in Bass and a little bass in Drums. Turn both off to clear the low end.</>],
            [<>What counts as vocals</>, <>Pitched sound in the middle of the stereo picture: a centred keyboard, lead synth or solo goes there too, and on a mono recording most melodic parts do.</>],
            [<>Guitars</>, <>Their lowest notes go to Bass; strummed or palm-muted chugs partly go to Drums.</>],
          ]}
        />
        <Tip title="A dubstep beat over a rock song:">
          Load the rock track on A and your dubstep track (or the beat player) alongside. On A, turn off <Ui>Drums</Ui> and <Ui>Bass</Ui>: the
          singing and guitars stay, and your dubstep drums and wobble bass no longer fight the band's. Sync the dubstep deck to A, or A to it.
        </Tip>
        <h3>Live beat grids</h3>
        <p>
          A band with a live drummer drifts: it speeds up into a chorus and slows down at the end, and some songs change tempo outright. Audio Pro
          follows every beat it hears, so the grid bends with the band (the BPM box says <b>live</b>, and its tempo moves as the track plays). Sync,
          loops, beat jumps, the slicer, Quantize and the sample pads all use these beats, so they stay in time on a live recording. A steady
          electronic track gets an even grid.
        </p>
        <p>
          If a grid is off, use the deck's <Ui>Grid</Ui> menu: halve or double a tempo found at double or half speed, make the beat under the play
          head the start of a bar, move the grid ±10 ms, or switch between the live grid and an even one at the track's typical tempo. Your fixes
          are saved with the track in the library.
        </p>
        <ul>
          <li>Trap and dubstep usually come out at half speed (70 rather than 140 BPM): double them if you count 140.</li>
          <li>Bars always have four beats; songs in 3/4 or 6/8 are counted in fours. A song with an extra odd bar is off by a beat or two after it: set the bar start again there.</li>
          <li>A track that drifts only a little (within about 30 ms) gets an even grid. Music with no clear beat (ambient, speech) still gets a grid, but it means nothing.</li>
        </ul>
        <h3>Sync and the Master deck</h3>
        <ul>
          <li>The <b>Master</b> deck (lit crown) is the one the others follow. The first deck with a beat grid becomes the Master; press another deck's <Ui>Master</Ui> to hand it over.</li>
          <li><Ui>Sync</Ui> on a deck takes the Master's tempo and moves onto its beat, then keeps it there with small, inaudible corrections, so two live recordings that both drift stay together.</li>
          <li>A track at half or double the Master's tempo (70 against 140 BPM) lines up with every other beat.</li>
          <li>Moving the Master's tempo fader takes the synced decks with it. Moving a synced deck's own tempo fader turns its Sync off.</li>
        </ul>
        <h3>Keys</h3>
        <p>
          Tracks sound good together when their keys are the same or next to each other on the Camelot wheel (8A with 7A, 9A or 8B). A deck's key
          turns green when it fits the Master's. If it does not, <Ui>Match</Ui> shifts it by the fewest semitones that make it fit, without changing
          its tempo; <Ui>Key − / +</Ui> shift it by hand, and <Ui>Lock</Ui> keeps the key when you change the tempo.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-dj-library',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ track library and crates',
    desktop: true,
    keywords: 'library crates playlists set list collection tracks saved kept between sessions cue points hot cues beat grid bpm key energy rating tags comment colour recently played backup restore export import streaming soundcloud beatport tidal apple music',
    body: (
      <>
        <p>
          <Ui>Library</Ui> in the drawer under the decks keeps your tracks between sessions: every file you load on a deck goes in, with its cue
          point, hot cues, beat grid, BPM, key and an <b>energy</b> rating (1 calm to 10 peak time). Add more with its add button, or drop files on
          it. The library keeps its own copy of each file on this computer, so it still plays when the original moves.
        </p>
        <Defs
          rows={[
            [<>Loading</>, <>Drag a track onto a deck, or use the deck buttons on its row. A track already on a deck is marked with that deck's letter.</>],
            [<>Search and sort</>, <>Type a name, a tag, a key (8A or A minor) or a BPM (128); click a column to sort by it. The key column shows which tracks fit what is playing.</>],
            [<>Crates</>, <>Playlists: make one, drag tracks onto it and put them in the order you want, as a set list. <Ui>Recently played</Ui> lists what you played last.</>],
            [<>Details</>, <>Edit a track's tags, comment, colour, rating, BPM and key.</>],
            [<>Backup</>, <>Save your crates, cues, ratings and tags to a file (not the audio itself), and restore them later or on another computer: they are matched to tracks by their sound, so renamed files still match.</>],
          ]}
        />
        <Note>
          In private browsing, or when the browser blocks storage, the library works for this session only (the tab says so). The desktop app always
          keeps it.
        </Note>
        <p>
          Streaming services (SoundCloud, Beatport, Tidal, Apple Music) are not built in: they only open their catalogues to partner apps, and their
          tracks are protected, so they cannot be loaded on a deck. Buy or download the files and add them to the library instead.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-dj-mapping',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ keyboard, MIDI controllers and touch screens',
    desktop: true,
    keywords: 'controls keyboard shortcuts keybinds key bindings custom remap midi controller ddj pioneer numark hercules traktor learn map mapping jog wheel lights leds touch screen multi-touch fingers headphones audio interface outputs sound card',
    body: (
      <>
        <h3>Changing the keys</h3>
        <p>
          <Ui>Controls</Ui> (top right of the DJ view) lists every control: play, cue, sync, the pads and their modes, loops, stems, EQs, filters,
          faders, the crossfader, the sample pads and more, with the keys and MIDI controls that play them. To give one a key, press its{' '}
          <Ui>Learn</Ui> button, then the key (with <K>Shift</K>, <K>Alt</K> or <K>Ctrl</K> if you like); or use <Ui>Click a control</Ui> and click
          the knob or button on the DJ view itself. A knob or fader can have one key to turn it down and another to turn it up. Changed keys are kept;
          you can reset one control or all of them, and save or load your layout as a file.
        </p>
        <h3>MIDI DJ controllers</h3>
        <Steps>
          <li>Plug in the controller, open <Ui>Controls</Ui> and press <Ui>Connect MIDI</Ui> (the system asks once).</li>
          <li>Press <Ui>Learn</Ui> next to a control (or <Ui>Click a control</Ui>), then move the knob, fader or jog wheel, or press the button, on the controller.</li>
          <li>Repeat for the controls you want. Jog wheels scratch while you touch them and bend the pitch when you turn the rim; buttons with lights light up when their control is on.</li>
        </Steps>
        <p>
          Two hands on hardware are what make two EQs and a fader at the same time possible. Controllers that are not MIDI devices (some use their
          maker's own USB protocol) cannot be used, and the app does not export to CDJ / club USB sticks, which use a closed format.
        </p>
        <h3>Touch screens</h3>
        <p>
          Every finger works a control of its own: turn two EQ knobs while you hold a hot cue, or play several pads at once. Buttons act the moment
          your finger lands, and held buttons (pads, Rev, nudge) last until it lifts, even if it slides off.
        </p>
        <h3>Headphones on a sound card</h3>
        <p>
          With a sound card or DJ controller that has four outputs, pick <Ui>Outputs 3–4</Ui> in the headphone setup (the button in the middle of
          the mixer): the speakers get the main mix in full stereo on outputs 1–2 and your headphones the cue in full stereo on 3–4. A second sound
          card or a USB headset works too (<Ui>Another device</Ui>), a little behind the main mix. <Ui>Split (one output)</Ui> needs only one stereo output
          and a split cable.
        </p>
      </>
    ),
  },
  {
    id: 'audio-pro-sounds',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: beats, wubs and sounds',
    desktop: true,
    keywords: 'sounds beats drum machine drum pattern step sequencer wub wobble dubstep bass growl reese 808 acid riser air horn siren laser impact computer sounds bleeps 8-bit robot background rain vinyl crackle tempo key camelot tap add to files my beats loop one-shot',
    body: (
      <>
        <p>
          The Sounds view makes beats and sounds at any tempo and key: drum beats in two dozen styles (house, techno, hip-hop, trap, dubstep, drum
          &amp; bass, reggaeton and more), wubs and basslines, DJ effects such as air horns and risers, computer sounds, and backgrounds such as
          vinyl crackle and rain. They are made on your computer, so every part of them can be changed.
        </p>
        <h3>Make a sound and use it</h3>
        <Steps>
          <li>Pick a beat or a sound in the library. Press <K>Space</K> (or ▶) to hear it; a loop keeps playing and picks up each change you make.</li>
          <li>Set the tempo: type the <Ui>BPM</Ui>, click <Ui>Tap</Ui> in time with the music, or pick a style's usual tempo. Set the <Ui>Key</Ui>: bass lines and other notes follow it, drums do not.</li>
          <li>Change it: turn a sound's knobs (speed, shape, cutoff and so on), or edit a beat's pattern (see below). Point at any control to see what it does.</li>
          <li>Choose a <Ui>Length</Ui> (one loop, or 8 to 64 bars) and click <Ui>Add to Files</Ui>. The new file is named with its tempo and key, ready to drag onto a Multitrack track or a DJ deck, to edit, or to save with Save as.</li>
        </Steps>
        <Tip title="Match your track:">
          Use your track's BPM and key, so the new sound fits it. Files shows them once the track has been measured, for example after loading it on a
          DJ deck.
        </Tip>
        <h3>The sounds</h3>
        <Defs
          rows={[
            [<>Bass &amp; wubs</>, <>The dubstep <b>wub</b> (a bass whose tone wobbles in time with the beat), growls, the Reese bass, sub drops, 808 slides and an acid line.</>],
            [<>FX &amp; transitions</>, <>Air horn, dub siren, riser and snare-roll build-ups for before a drop, downlifter, impact, reverse cymbal and laser zap.</>],
            [<>Computer sounds</>, <>Bleeps, 8-bit arpeggio, glitch stutter, data transfer, robot voice, power up and down, sci-fi scanner.</>],
            [<>Backgrounds</>, <>Vinyl crackle, rain, wind, ocean waves, a pad and a plucked arpeggio, to lay under a mix.</>],
          ]}
        />
        <p>
          Each sound is a <b>loop</b> or a <b>one-shot</b> (it plays once: one horn blast, one hit, one sweep), and its tags show whether it
          follows the tempo and the key. On a DJ pad, a one-shot such as the air horn or the siren lasts as long as you hold the pad, then dies
          away; a quick tap gives a short blast. <Ui>Reset</Ui> puts its settings back.
        </p>
        <h3>Editing a beat</h3>
        <Defs
          rows={[
            [<>Steps</>, <>Each row is one drum and each square a sixteenth of a bar. Click a square to turn a hit on or off, or drag to paint several. <K>Shift</K>-click makes a soft hit; right-click makes a quick roll.</>],
            [<>Rows</>, <>Pick the instrument; <Ui>M</Ui> mutes it; the knobs set its level, tuning and length; × removes it. <Ui>+ Instrument</Ui> adds a row.</>],
            [<>Kit · Swing · Length</>, <>The drum sounds (808, 909, Lo-fi or Heavy), the shuffle (50% is straight) and 1, 2 or 4 bars.</>],
            [<>Bass line</>, <><Ui>+ Bass line</Ui> adds one: wobble, growl, Reese, sub, 808 or acid. Click a cell for a note, drag up or down to change its pitch, and <K>Shift</K>-click to hold it into the next cell. A wobble bass can wobble at a different speed on each beat: 1/4 is one wub a beat, 1/16 four.</>],
            [<>Keys</>, <>On a focused square, <K>Enter</K> or <K>Space</K> turns it on or off; on a bass note, <K>↑</K> / <K>↓</K> change its pitch and <K>Delete</K> clears it.</>],
            [<>Save · Use in DJ</>, <><Ui>Save</Ui> keeps the beat in <Ui>My beats</Ui>. <Ui>Use in DJ</Ui> puts it on the DJ beat player (see <Go to="audio-pro-pads">beat player and pads</Go>).</>],
          ]}
        />
        <Note>Picking a beat sets the BPM (and, if it has a bass line, the key) to the beat's own. Change them after picking it.</Note>
      </>
    ),
  },
  {
    id: 'audio-pro-pads',
    group: 'Audio Pro (sound & DJ)',
    title: 'Audio Pro: DJ beat player and sample pads',
    desktop: true,
    keywords: 'sampler pads sample pad air horn siren riser beat player drum loop dj keys z x c v b n m quantize starter set stop pads edit pads put on pad clock',
    body: (
      <>
        <p>
          Under the decks, <Ui>Beats &amp; samples</Ui> plays a drum beat and up to eight sound pads over your mix, in time with a deck. They go
          straight to the master, so the crossfader and channel faders do not change them.
        </p>
        <h3>The beat player</h3>
        <ul>
          <li>Pick a beat and press ▶: it starts on the next beat. The four lights show the beat of the bar.</li>
          <li><Ui>A</Ui> to <Ui>D</Ui> follow that deck's tempo and beat (and its key, when <Ui>Key</Ui> is on auto), even while you move its tempo fader and through the tempo changes of a live grid. <Ui>Free</Ui> uses a BPM you type.</li>
          <li>The <Ui>Beat</Ui> knob sets its volume. <Ui>Filter</Ui> (beat only) makes it muffled to the left and thin to the right: start it filtered and turn it back to the centre to bring it in smoothly.</li>
          <li>The pencil opens the beat in Sounds; change it there and press <Ui>Use in DJ</Ui>.</li>
        </ul>
        <h3>The pads</h3>
        <Defs
          rows={[
            [<>Playing a pad</>, <>Press it, or press <K>Z</K> <K>X</K> <K>C</K> <K>V</K> <K>B</K> <K>N</K> <K>M</K> <K>,</K> for pads 1 to 8 while the DJ view has the focus (or the keys you chose in <Ui>Controls</Ui>). A lit pad is playing. Several pads can play at once, and on a touch screen each finger plays its own pad.</>],
            [<>Loops and one-shots</>, <>A loop starts with one press and stops with the next. A one-shot plays for as long as you hold the pad and then dies away, so an air horn is one horn: hold it for a long blast, tap it for a short one. With Quantize on, loops and tempo-tied sounds start on the next beat (a tap that ends before then still plays briefly); an air horn, impact or laser fires at once, so the timing is yours.</>],
            [<>Pads · Stop pads</>, <>The <Ui>Pads</Ui> knob is the volume of every pad; <Ui>Stop pads</Ui> stops them all (the beat carries on).</>],
            [<>Choosing the sounds</>, <><Ui>Edit pads</Ui>, then pick a sound for each pad (× clears it; the pencil opens it in Sounds). <Ui>Starter set</Ui> loads an air horn, siren, riser, impact, wub, laser, bleeps and vinyl crackle. In Sounds, <Ui>Put on pad</Ui> puts a sound with your settings on the pad you pick.</>],
            [<>Always in time and in key</>, <>Pads are made at the clock's tempo and key, so they fit whatever is playing.</>],
            [<>Headphones</>, <>The headphone button sends the beat and pads to your headphones (set up where they are with the headphone setup button in the mixer; see <Go to="audio-pro-dj-controls">DJ controls</Go>).</>],
          ]}
        />
        <Tip title="A build-up into a drop:">
          With the Starter set, the riser is pad 3 (<K>C</K>). With Quantize on, press it the number of bars before the drop shown in its{' '}
          <Ui>Bars</Ui> setting (4 to start with): it starts on the beat and peaks on the drop.
        </Tip>
      </>
    ),
  },

  // ───────────────────────────── Reference ─────────────────────────────
  {
    id: 'shortcuts',
    group: 'Reference',
    title: 'Keyboard shortcuts',
    keywords: 'keyboard shortcuts keys hotkeys',
    body: (
      <>
        <h3>Everywhere</h3>
        <Shortcuts
          rows={[
            ['F1', 'Open this guide'],
            ['Ctrl+O', 'Open a file'],
            ['Ctrl+N', 'New document (desktop app)'],
            ['Ctrl+S', 'Save'],
            ['Ctrl+Shift+S', 'Save as / Convert'],
            ['Ctrl+P', 'Print'],
            ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
            ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab (desktop app)'],
            ['Ctrl+W', 'Close tab (desktop app)'],
            ['Ctrl+Shift+A', 'Show or hide the coding agent (licensed desktop app)'],
            ['Ctrl+Shift+L', 'Switch between light and dark mode (desktop app; View ▸ Appearance also follows the system)'],
            ['Ctrl+= / Ctrl+-', 'Zoom documents and PDFs in / out (Ctrl+0: 100%)'],
          ]}
        />
        <h3>Documents</h3>
        <Shortcuts
          rows={[
            ['Ctrl+B / Ctrl+I / Ctrl+U', 'Bold / italic / underline'],
            ['Ctrl+K', 'Link'],
            ['Ctrl+Enter', 'Page break'],
            ['Ctrl+F', 'Find & replace'],
            ['Ctrl+] / Ctrl+[', 'Grow / shrink font'],
            ['Ctrl+Shift+8', 'Show formatting marks'],
          ]}
        />
        <h3>Video &amp; audio (Quick edit)</h3>
        <Shortcuts
          rows={[
            ['Space / K', 'Play / pause'],
            ['← / →', 'Previous / next frame (Shift: one second)'],
            ['I / O', 'Set the clip start / end'],
          ]}
        />
        <h3>Studio</h3>
        <Shortcuts
          rows={[
            ['Space', 'Play / pause'],
            ['← / →', 'Previous / next frame (Shift: ten frames)'],
            ['Home / End', 'Start / end'],
            ['S', 'Split at the playhead'],
            ['Delete', 'Delete the selected clip'],
            ['= / -', 'Zoom the timeline in / out'],
            ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
          ]}
        />
        <h3>Audio Pro: Multitrack</h3>
        <Shortcuts
          rows={[
            ['Space', 'Play / stop'],
            ['Home', 'Go to the start'],
            ['S', 'Split at the playhead'],
            ['P', 'Move the selected clip to the playhead'],
            ['← / →', 'Nudge the selected clip to the previous / next grid line (no clip selected: the playhead)'],
            ['Shift+← / Shift+→', 'Nudge a bar'],
            ['Alt+← / Alt+→', 'Nudge 1 ms'],
            ['Alt', 'Hold while dragging or dropping a clip to place it freely (no snapping)'],
            ['Ctrl+D', 'Duplicate the selected clip'],
            ['Delete', 'Delete the selected clip'],
            ['Ctrl+Z / Ctrl+Y', 'Undo / redo (clips, notes, automation and MIDI imports)'],
            ['Ctrl+Wheel', 'Zoom the timeline (Shift+Wheel scrolls it)'],
            ['Q / Shift+Q', 'Piano roll: quantize the selected notes (Shift: also even out their lengths)'],
            ['↑ / ↓', 'Piano roll: transpose the selected notes (Shift: an octave). Automation lane: change the selected points'],
            ['← / →', 'Piano roll or automation lane: move the selection a grid step (Shift in the piano roll: a bar)'],
            ['Ctrl+A / Ctrl+D', 'Piano roll: select all / duplicate the selection (Ctrl+A also selects all points in a lane)'],
            ['Ctrl+Drag', 'Automation lane: paint a curve (or turn on the lane\'s pencil)'],
            ['Esc', 'Close the Wobble panel; clear the selection'],
          ]}
        />
        <h3>Audio Pro: DJ</h3>
        <Shortcuts
          rows={[
            ['Space', 'Play / stop every deck together'],
            ['Q / P', 'Play / pause deck A / deck B'],
            ['W / O', 'CUE deck A / deck B (Alt: set the cue point exactly here)'],
            ['E / I', 'Sync deck A / deck B'],
            ['1 2 3 4', 'Hot cues 1–4 of deck A (Alt: save exactly here; Shift: clear)'],
            ['7 8 9 0', 'Hot cues 1–4 of deck B (Alt: save exactly here; Shift: clear)'],
            ['← / →', 'Move the crossfader towards A / B'],
            ['Z X C V B N M ,', 'Sample pads 1–8 (hold a one-shot for a longer sound)'],
          ]}
        />
        <p>
          These are the starting keys. <Ui>Controls</Ui> in the DJ view changes them and gives keys (or MIDI controls) to everything else: decks C
          and D, the pad modes, loops, stems, EQs, faders and more. See <Go to="audio-pro-dj-mapping">keyboard, MIDI controllers and touch screens</Go>.
        </p>
        <h3>Audio Pro: Edit</h3>
        <Shortcuts
          rows={[
            ['Space', 'Play / pause (the selection, or from the cursor)'],
            ['Ctrl+X / Ctrl+C / Ctrl+V', 'Cut / copy / paste'],
            ['Ctrl+Shift+V', 'Mix paste: lay the clipboard over the sound'],
            ['Delete', 'Delete the selection'],
            ['Ctrl+T', 'Trim to the selection'],
            ['Ctrl+A / Esc', 'Select everything / clear the selection'],
            ['Home / End', 'Go to the start / end'],
            ['= / -', 'Zoom in / out (Ctrl+Wheel zooms around the pointer)'],
            ['M', 'Add a marker'],
            ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
          ]}
        />
        <h3>Audio Pro: Sounds</h3>
        <Shortcuts
          rows={[
            ['Space', 'Play / stop the preview (when no control has the focus)'],
            ['Enter', 'Turn the focused step on or off'],
            ['↑ / ↓', 'Raise / lower the focused bass note'],
            ['Delete', 'Clear the focused bass note'],
          ]}
        />
        <h3>Pro Photo</h3>
        <Shortcuts
          rows={[
            ['V M L W', 'Move · Marquee · Lasso · Magic Wand'],
            ['B E S J', 'Brush · Eraser · Clone Stamp · Spot Healing'],
            ['O G T U I H', 'Dodge/Burn · Bucket/Gradient · Type · Shape · Eyedropper · Hand'],
            ['Ctrl+J / Ctrl+Shift+J', 'Layer via copy / cut'],
            ['Ctrl+T', 'Free transform'],
            ['Ctrl+A / Ctrl+D / Ctrl+Shift+I', 'Select all / deselect / inverse'],
          ]}
        />
        <h3>Photos (Quick edit)</h3>
        <Shortcuts
          rows={[
            ['Enter / Esc', 'Apply / cancel a crop'],
            ['Delete', 'Delete the selected text, shape or drawing'],
            ['Arrow keys', 'Nudge the selected item'],
          ]}
        />
      </>
    ),
  },
  {
    id: 'desktop-app',
    group: 'Reference',
    title: 'Desktop app: license and updates',
    desktop: true,
    keywords: 'license key activate purchase update version restart log',
    body: (
      <>
        <h3>License</h3>
        <p>
          <Ui>Help ▸ Enter License Key…</Ui> activates a license you bought. Paste the key from the e-mail and click Activate; it shows{' '}
          <Ui>View License Info…</Ui> afterwards. A license is for one computer. All features work without one. The app re-checks an activated
          license whenever it checks for updates, so a refund or revoke is applied on that same schedule (window title, Help menu, and a notice).
        </p>
        <h3>Updates</h3>
        <p>
          The app checks for new versions in the background and downloads them for you. When one is ready, a banner offers <Ui>Restart now</Ui>,
          or it installs the next time you close the app. <Ui>Help ▸ Check for Updates…</Ui> checks immediately; <Ui>Show Update Log</Ui> helps if
          something goes wrong.
        </p>
      </>
    ),
  },
  {
    id: 'troubleshooting',
    group: 'Reference',
    title: 'Troubleshooting',
    keywords: 'problem error help faq cannot open save download slow encoder permission',
    body: (
      <>
        <Defs
          rows={[
            [<>Save downloads a copy instead of saving</>, <>Your browser can't write to files (Firefox, Safari, phones). Use Chrome or Edge, or the desktop app, to save in place.</>],
            [<>“Press Save once to let the browser save this file automatically”</>, <>The browser needs your permission to change the file. Press <Ui>Save</Ui> and allow it; auto-save then works.</>],
            [<>A video or sound file won't open, or takes long</>, <>Formats the built-in decoders can't read are converted once on opening. Very large files in such formats are best converted to MP4 first, especially on phones.</>],
            [<>Studio can't add a file</>, <>Open the file on its own first (it is converted), save it as MP4 or WAV, then add that.</>],
            [<>“No encoder for … is available”</>, <>That codec isn't available on this computer. Pick MP4 (H.264) or WebM in Save as.</>],
            [<>The text I covered in a PDF can still be copied</>, <>White-out hides text but doesn't remove it. See <Go to="pdf">PDF editing</Go>.</>],
            [<>I forgot a file's password</>, <>It can't be recovered; encryption has no back door.</>],
            [<>Audio Pro: a DJ pad loops, jumps or changes the pitch instead of saving a hot cue</>, <>The pads are in another mode (Roll, Slicer, Beat jump or Pitch play). Press <Ui>Hot cue</Ui> above them.</>],
            [<>Audio Pro: a hot cue jumps to the start of the track</>, <>That pad already holds a cue (a saved pad is filled in and shows its time; an empty one is dashed and says “empty”), so pressing it jumps there. <K>Alt</K>-click it to save the current position over it, or <K>Shift</K>-click or right-click to clear it. See <Go to="audio-pro-dj-controls">DJ controls</Go>.</>],
            [<>Audio Pro: CUE takes the deck back to the start</>, <>While a deck plays, CUE returns to the cue point and stops (like a CDJ); a freshly loaded track's cue point is its first beat. To mark a spot while playing, use a hot cue.</>],
            [<>Audio Pro: Sync or a loop drifts off the beat</>, <>The beat grid is off. In the deck's <Ui>Grid</Ui> menu, turn on <Ui>Live grid</Ui> for a band recording, halve or double a tempo found at double or half speed, or set the bar start. See <Go to="audio-pro-dj-stems">live beat grids</Go>.</>],
            [<>Audio Pro: a stem button has a dashed edge, or muting it changes nothing yet</>, <>The track is still being split; the button shows how far it has got. The part not split yet plays whole. A track can also be too quiet or too short to split.</>],
            [<>Audio Pro: Outputs 3–4 can't be picked</>, <>The main output has only two channels. Pick your four-output sound card or controller in <Ui>Main output</Ui> in the same box, or use <Ui>Another device</Ui> or <Ui>Split (one output)</Ui>.</>],
            [<>Audio Pro: my MIDI controller does nothing</>, <>Open <Ui>Controls</Ui>, press <Ui>Connect MIDI</Ui> and allow it, then <Ui>Learn</Ui> each control. Controllers that are not MIDI devices (some use their maker's own USB protocol) can't be used.</>],
            [<>Audio Pro: the DJ library is empty next time</>, <>The browser is not keeping files (private browsing, or storage is blocked); the library tab says so. Use a normal window, or the desktop app.</>],
            [<>Audio Pro: the Multitrack bars don't match the music</>, <>Type the song's tempo in <Ui>BPM</Ui>. The first file you add sets it, but a tempo measured at half or double speed needs correcting.</>],
            [<>Audio Pro: a clip won't go exactly where I drop it</>, <>Snapping moves it to the grid, the playhead or a nearby clip edge. Hold <K>Alt</K> while dragging, or turn off the magnet. See <Go to="audio-pro-multitrack">placing a clip exactly</Go>.</>],
            [<>Audio Pro: a note clip is silent, or plays what it played before</>, <>After an edit, notes take a moment to turn into sound; the toolbar shows <Ui>Preparing notes…</Ui> until they are ready (a long Pad clip can take a few seconds). Notes before the clip's trimmed start are kept but not played, and the Drum kit plays only its named keys.</>],
            [<>Audio Pro: a Pan or Low cut knob (or the wobble's Rate or Depth) is greyed out</>, <>That track has an automation lane with points for it, and the lane is in charge. Clear the lane with its eraser, or remove it, to use the knob again.</>],
            [<>Audio Pro: can I use VST plugins such as Serum or Vital?</>, <>Not in this app: plugins are native programs that need a plugin host. Export or record the plugin's sound in a program that hosts it and add the audio file. See <Go to="audio-pro-multitrack-notes">notes, automation and the wobble</Go>.</>],
          ]}
        />
        <p>Your files never leave your device, so there is nothing to reset online. Reopening the file from Recent is always safe.</p>
      </>
    ),
  },
];
