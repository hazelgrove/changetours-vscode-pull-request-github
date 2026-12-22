# Reviewing Change Tours
![The review screen](images/review-screen.png)

The text of the tour is on the left and the code it is about on the right. They move together: scroll, or go from paragraph to paragraph, and the code follows; click code, and its paragraph is found. There is nothing to filter and nothing to clear.

- **Start** shows the headings and first sentences: the tour in a page. The outline shows how much of each section you have viewed and where you are.
- Where the author highlighted lines, those are shown with a little around them. The rest is folded and opens in place.
- What you read is marked **viewed** by itself: not what flew past, and not what is folded. `z` takes the latest of these marks back, and a box you clear stays clear.
- **Viewed** marks and your position are kept. A tour that is open in two editors has the same marks in both. When the tour changes after a push, only hunks whose edit changed lose their mark.
- **Tests** (`t`) goes from a section to its tests, and from tests to the code. `b` goes back.
- **All changes** (`a`) is a plain list of files with the same marks. Every hunk there says where the tour talks about it, or why it is left out.
- Every hunk names its file, also while its code scrolls. Point at the name for the whole path.
- Where the page knows findings of an earlier review, they stand at their lines. The outline counts the open ones; `f` and `Shift+F` go to the next and the previous.
- Where the page takes feedback, `x` says that this wasted your attention and `X` that something is missing here. Press it again to say why. On a folded section they are about the section. VS Code keeps this on your computer; **Change Tour: Show Feedback on This Tour** opens the file.
- `/` searches text, files and code.
- `c` comments on the code: on the selected lines, or the ones the tour points at. You can also drag over line numbers. `Shift+C` comments on the paragraph. What you are writing stays when the tour is updated, and goes along with its lines; if those are gone or changed, you are asked to choose again. Comments need the pull request to be checked out.
- `o` opens the file, in the diff editor. In a folded section it opens the section, too, and `m` marks the whole section.
- `l` puts text and code in one column, as on a narrow window.

The keys to begin with are `j` and `k` (paragraph), `J` and `K` (section) and `v` (viewed, and go on). `?` lists them all, and can switch single-letter keys off.

The diff is always inline here; **Toggle Diff Layout** is for the edit mode.

## The same screen in a web page

`npm run bundle:review-screen` builds `dist/review-screen/`: one script, one stylesheet, and a page to try them on (`node scripts/review-screen/serve.js`). See [webviews/reviewScreen/README.md](../webviews/reviewScreen/README.md).
