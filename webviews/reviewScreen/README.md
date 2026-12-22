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
| `remember(memory)` | Store this JSON value and give it back as `memory` next time. It holds the viewed marks and the position. |
| `openFile({ file, previousFile, side, startLine, endLine, patch })` | Open a file at some lines. |
| `loadLines({ file, side, startLine, endLine })` | Promise of these lines, for "Show lines around". Fewer lines mean the file ends. |
| `postComment({ file, side, startLine, endLine, body })` | Promise of the new thread. Reject to say why not; the text is kept. |
| `reply(thread, body)` | Promise of the new comment. |
| `openLink(url)` | Without it, links open in a new tab. |
| `refresh()` | Look for a newer state of the pull request, then call `update`. |
| `renderExample(element, program, options)` | Show a block marked `live`; returns `{ update, unmount }`. |

**The data** (third argument, and `update`):

- `tour`: the text of the `.changetour.md` file.
- `pullRequest`: `{ headSha, files: [{ file, previousFile, patch }] }`, with patches as GitHub's API gives them. With it, All changes is complete and the screen says what changed since the tour was written.
- `threads`: `[{ id, file, side, startLine, endLine, resolved, comments: [{ id, author, createdAt, body, url }] }]`. `side` is `'old'` or `'new'`.
- `notes`: findings of a review, `[{ id, kind, headline, body, file, side, startLine, endLine, state, url, actions }]`. See below.
- `memory`: what `remember` was last given. Only for `mount`.
- `tourFile`: path of the tour in the repository. With it, paragraphs can be commented on.
- `unavailable`: `{ comments, files }`, a sentence each, when something cannot be done right now.
- `appearance`: `'light'` or `'dark'`. Default: what the browser says.

**Findings** stand under their last line, and are counted in the outline; `f` goes to the next one. Line numbers are those of the pull request as it is now, so pass `pullRequest` too: then a hunk that only moved since the tour was written is shown where it is now.

- `kind` is a word or two (`bug`, `question`). `headline` and `body` are Markdown. `side` is `'new'` unless you say `'old'`.
- `state`: leave it out, or say `'open'`, and the finding is counted and shown in full. Any other word (`'fixed'`, `'dismissed'`) folds it to one line with that word.
- `actions`: `[{ label, run }]`, a button each. When `run` returns a promise, the button waits for it; reject to say why it failed. To show the result, call `update({ notes })` with the whole new list.
- A finding on lines no hunk of the tour shows is listed at the end of the tour, and `f` goes there too.

The types, with every detail, are in `host.ts`. From OCaml, a JavaScript object with these fields is enough: leave out what you do not have, and return ordinary promises.

**Colours and fonts** are the `--ctr-…` variables at the top of `review.css`. Set them on `.ctr`, in a stylesheet after that one.

**A page with strong styles of its own** (on every `button`, say) should mount in a shadow root, with the stylesheet in it. The VS Code webview does: `webviews/codeTourEditorView/reviewScreenHost.tsx`.

**Examples in frames.** A frame gets at least 700 pixels of width (on a phone the reader pans it sideways) and 320 of height, or the block's `height`. Before stands above after unless both have 700. Give the frame no `allow` for the focus: Chrome's `focus-without-user-activation` does nothing in an ordinary browser but log an error. The screen itself keeps clicks and scrolling from the example until the reader clicks "Click to use". Until then it also takes the keyboard back when the page in the frame grabs it, and undoes the scrolling that page causes. A key pressed in the few milliseconds before that still goes to the frame.

The whole program goes to `renderExample`. When its first line is a comment (`# text #`, `// text`, …), the screen shows that as the caption, and leaves it out of the code view.

**Keys** work while nothing outside the screen has the focus.
