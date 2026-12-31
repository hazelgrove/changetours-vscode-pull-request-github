# The review screen in a page

`npm run bundle:review-screen` writes `dist/review-screen/change-tour-review.js` and `change-tour-review.css`. They need nothing else. The script defines one global, `ChangeTourReview`.

```html
<link rel="stylesheet" href="change-tour-review.css">
<div id="review" style="height: 100vh"></div>
<script src="change-tour-review.js"></script>
<script>
	const screen = ChangeTourReview.mount(document.getElementById('review'), host, { tour, memory });
	screen.update({ threads });   // any part of the data; the reviewer keeps their place
	screen.unmount();
</script>
```

The element needs a height of its own. The screen scrolls inside it.

**`host`** is a plain object of functions, all optional. What is missing has no button on the screen.

| Function | For |
|---|---|
| `remember(memory, changes)` | Store this JSON value and give it back as `memory` next time. `changes` is for a tour that is open twice, see below. A mark comes at once, a new position within half a second. It holds the viewed marks, how each was set (`by`: `'reading'` or `'hand'`), what was read of the rest, and the position. |
| `openFile({ file, previousFile, side, startLine, endLine, patch })` | Open a file at some lines. |
| `loadLines({ file, side, startLine, endLine })` | Promise of these lines, for "Show lines around". Fewer lines mean the file ends. |
| `postComment({ file, side, startLine, endLine, body })` | Promise of the new thread. Reject to say why not; the text is kept. |
| `reply(thread, body)` | Promise of the new comment. |
| `openLink(url)` | Without it, links open in a new tab. |
| `refresh()` | Look for a newer state of the pull request, then call `update`. |
| `renderExample(element, program, options)` | Show a block marked `live`; returns `{ update, unmount }`. `options.setHeight(px)` sets the height once the page inside has said it. |
| `exampleHeight(program, language)` | The pixels such a block needs for its program. `height=N` in the block can only add to it. Readers drag the edge below an example to resize it; a double-click brings the first height back. |
| `feedback(feedback)` | The reader says that a paragraph, hunk or example wasted their attention, or that something is missing. See below. |
| `record(events)` | Keep a record of reading. See below. |

**The data** (third argument, and `update`):

- `tour`: the text of the `.changetour.md` file.
- `pullRequest`: `{ headSha, files: [{ file, previousFile, patch }], changedSince? }`, with patches as GitHub's API gives them. With it, All changes is complete and the screen says what changed since the tour was written.
- `threads`: `[{ id, file, side, startLine, endLine, resolved, comments: [{ id, author, createdAt, body, url }] }]`. `side` is `'old'` or `'new'`.
- `notes`: findings of a review, `[{ id, kind, headline, body, file, side, startLine, endLine, state, url, actions }]`. See below.
- `memory`: what `remember` was last given. Only for `mount`.
- `marks`: marks set on another screen with this tour, the `changes` its `remember` got. Only for `update`.
- `tourFile`: path of the tour in the repository. With it, paragraphs can be commented on.
- `unavailable`: `{ comments, files }`, a sentence each, when something cannot be done right now.
- `appearance`: `'light'` or `'dark'`. Default: what the browser says.
- `reading`: other numbers for the marks set by reading, or `false` for none. Only for `mount`.

### The changed files

End the tour with a marked heading. Its subsections can mix prose and lists.

```markdown
## The changed files <!-- changetour:files -->

### Checking rows

- `src/types/Row.re`: Define rows and how to join them.
- `src/checker/Rows.re`, `test/T_rows.re`: Compare two rows.
  - Require absent labels only in patterns.
- `test/golden/**`: Written by `make golden`.
```

With `pullRequest`, each top-level list item starting with backticked paths becomes a passage. Select a path to open its hunks. A pattern or comma-separated list opens the matching files first. Paths match the current names in `pullRequest.files`. Counts use the added and removed lines in the supplied patches. Without a patch the row offers `openFile` at line 1 if available. Without the pull request the list stays Markdown.

Pass `pullRequest.changedSince` as an optional array of current paths for described files whose edits have changed since the tour was written. The notice counts these files and **Show** goes to the first in reading order. Each file and its closed group say “changed since”. The screen checks those patches for hunks the tour does not show and includes them in All changes and the closing summary. Omit the field to rely on the descriptions alone.

Read the descriptions like other text, with `j` and `k` or by scrolling. The outline counts each description as one text passage and section marks include them. The top bar counts the tour's explicit hunks. Opening a file never adds to that total. A repeated hunk links to its earlier passage and shares its marks. Other hunks can be marked for All changes. A reader can finish the tour with every file closed.

### Review state

**Texts being written** survive every `update`, with the caret where it was, until the reader sends or drops them. A comment goes along with its lines; `postComment` gets the numbers they have then. When a line is gone, changed, or could be one of two, the text stays, cannot be sent, and asks the reader for the line. A paragraph that changed is asked for in the same way. A reply whose thread is no longer in `threads` stands at the bottom until the thread is back. Only `unmount` ends them, so hide the element if the reader may come back to it: a hidden screen takes no keys. On a hunk that changed since the tour was written, `postComment` gets the present numbers of a line that is still there; other lines there cannot be commented on.

**One tour on two screens** (two tabs, two editors): each `memory` has only the marks of its own screen, so storing it as it is loses the other's. Store `ChangeTourReview.withChanges(memory, stored, changes)`, where `stored` is what you have now, and give the other screens `update({ marks: changes })`. `changes` is `{ viewed: { mark: by }, cleared: [mark], read }`, plain JSON. A server can apply it to its own store the same way.

**Findings** stand under their last line, and are counted in the outline; `f` goes to the next one. Line numbers are those of the pull request as it is now, so pass `pullRequest` too: then a hunk that only moved since the tour was written is shown where it is now.

- `kind` is a word or two (`bug`, `question`). `headline` and `body` are Markdown. `side` is `'new'` unless you say `'old'`.
- `state`: leave it out, or say `'open'`, and the finding is counted and shown in full. Any other word (`'fixed'`, `'dismissed'`) folds it to one line with that word.
- `actions`: `[{ label, run }]`, a button each. When `run` returns a promise, the button waits for it; reject to say why it failed. To show the result, call `update({ notes })` with the whole new list.
- A finding on lines no hunk of the tour shows is listed at the end of the tour, and `f` goes there too.

**Marks set by reading.** A hunk is marked viewed when a third of its changed lines were on the screen long enough and its end came into view, at whatever speed: who stays on a part and goes on chose what to skip. Text without code goes by its paragraphs. The unread lines on the screen share the time: 120 ms for a new line, 50 for a removed one, 50 for a word, together at least 1 second and at most 3. Time counts while the page is visible, with a key, pointer or scroll in it in the last 30 seconds (scrolling with the wheel does without the focus), and not while the page moves faster than 600 pixels a second. The reasons for the numbers are in `reading.ts`; `reading: { line: 400 }` changes one. Of a hunk of more than 60 lines, the lines that `highlights` names are a piece of their own: only they are shown and read, the head names them and the first thing they define, and `of 326` opens the rest. Folded lines need not be read: the box ticks by what is shown, and "24 of 96 lines seen" stands beside it until the rest was opened and read, too. A box cleared by hand stays clear, and `z` takes the latest automatic marks back. A box that ticked by itself, by reading or from another screen, less than a second before a click, `m` or Shift+V stays ticked, now by hand: it was meant for the empty box. While the pointer is down on a box, an `update` that would draw it anew waits.

**Feedback** is `{ id, kind, about, sections, paragraph, source, file, startLine, endLine, program, text, withdrawn, headSha }`. `kind` is `'wasted'` (key `x`) or `'missing'` (`X`); `about` is `'paragraph'`, `'hunk'`, `'example'` or `'section'`: a folded section stands for all in it, so there the keys are about the section, with its headings in `sections` and no file or paragraph. It comes at once. When the reader adds a line of text or takes it back, it comes again with the same `id`: the last one counts.

**The record** is a plain list of events, `{ type, time, … }`, with `time` in milliseconds since `open`, from a clock that never jumps. `open` has the time of day and a `format`, now 1.

- `view`: what was in view from `from` to `time`, with somebody there: hunks as `file:line` with the lines of their diff, counted from 1, and paragraphs and examples by id.
- `move` (`how`, `to`), `mark` (`on`, `by`, `marks`), `fold`, `comment` (`started`, `posted` or `given up`), `feedback`, `close`.

No text that was typed is in it, and nothing about the reader. Events come every five seconds, at most 100 at once, and when the page is hidden or closed. For that last batch, send with `fetch(url, { method: 'POST', body, keepalive: true })`: it arrives even when the page is gone, up to 64 kB. A record can end without `close`: a phone may close a hidden page without another word, and a page left for another one may come back. When the promise of `record` is rejected, the same events come again with the next batch. Sort by `time`: batches may overtake each other. Without `record` nothing is recorded.

**A server for the test page** is beside it: `node serve.mjs [--host 127.0.0.1] [--port 8123] [--log DIR]`. With `--log` it appends events and feedback (as `said`) to one file of JSON lines for each time a tour is opened, and gives the marks back to a browser that has none. It has no accounts: everybody who can reach it shares the marks.

The types, with every detail, are in `host.ts`. From OCaml, a JavaScript object with these fields is enough: leave out what you do not have, and return ordinary promises.

**Colours and fonts** are the `--ctr-…` variables at the top of `review.css`. Set them on `.ctr`, in a stylesheet after that one.

**A page with strong styles of its own** (on every `button`, say) should mount in a shadow root, with the stylesheet in it. The VS Code webview does: `webviews/codeTourEditorView/reviewScreenHost.tsx`.

**Examples in frames.** A frame gets at least 700 pixels of width (on a phone the reader pans it sideways) and 320 of height, or the block's `height`. Before stands above after unless both have 700. Give the frame no `allow` for the focus: Chrome's `focus-without-user-activation` does nothing in an ordinary browser but log an error. The screen itself keeps clicks and scrolling from the example until the reader clicks "Click to use"; a block that says `awake` (for a page that is only pointed at, not typed in) has none of this. Until then it also takes the keyboard back when the page in the frame grabs it, and undoes the scrolling that page causes. A key pressed in the few milliseconds before that still goes to the frame.

The whole program goes to `renderExample`. When its first line is a comment (`# text #`, `// text`, …), the screen shows that as the caption, and leaves it out of the code view.

**Keys** work while nothing outside the screen has the focus. What is typed in a text field of the screen does not reach the page around it; other shortcuts do.

**Hiding it** (`display: none`) is fine: the screen is where it was when it is shown again.

**In VS Code** the host is `webviews/codeTourEditorView/reviewScreenHost.tsx`. `npm run compile && npm run test:review-screen-vscode` opens a tour there and looks at the screen.
