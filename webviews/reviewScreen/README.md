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
- `memory`: what `remember` was last given. Only for `mount`.
- `tourFile`: path of the tour in the repository. With it, paragraphs can be commented on.
- `unavailable`: `{ comments, files }`, a sentence each, when something cannot be done right now.
- `appearance`: `'light'` or `'dark'`. Default: what the browser says.

The types, with every detail, are in `host.ts`. From OCaml, a JavaScript object with these fields is enough: leave out what you do not have, and return ordinary promises.

**Colours and fonts** are the `--ctr-…` variables at the top of `review.css`. Set them on `.ctr`, in a stylesheet after that one.

**A page with strong styles of its own** (on every `button`, say) should mount in a shadow root, with the stylesheet in it. The VS Code webview does: `webviews/codeTourEditorView/reviewScreenHost.tsx`.

**Examples in frames.** Set `iframe.allow = "focus-without-user-activation 'none'"` before `src`. In Chromium this stops the page in it from taking the keyboard. In other browsers the screen takes the keyboard back, a moment later. The screen itself keeps clicks and scrolling from the example until the reader clicks "Click to use".

**Keys** work while nothing outside the screen has the focus.
