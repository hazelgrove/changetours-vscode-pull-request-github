---
schemaVersion: 1
prNumber: 1
prOwner: example
prRepo: hazel
baseSha: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
headSha: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
---
# Types that take types

A list of numbers and a list of names have the same shape, but today they need two definitions. This change lets a type take a type, so that one definition serves both. It is a small made-up tour that shows what the format can hold: examples that run, plots, and code.

## 1. The design, by example

**Today the element type is fixed.** To get a list of names one writes the definition again.

```hazel
# a list of numbers #
type IntList = + Nil + Cons(Int, IntList) in
let xs : IntList = Cons(1, Cons(2, Nil)) in
xs
```

With the change, `List` takes the element type as `a`. The same program before and after: before, `a` is an unbound name.

```hazel live compare
# one definition for all lists #
type List(a) = + Nil + Cons(a, List(a)) in
let xs : List(Int) = Cons(1, Cons(2, Nil)) in
xs
```

What must still be rejected is a list that mixes types.

1. `Cons(1, Cons("two", Nil))` is an error at `"two"`.
2. `List` alone is not a type; the message says that it needs one argument.

> Should a missing argument be a hole, as elsewhere in Hazel, instead of an error?

The cost is paid when types are compared. Normalising each time doubles the time of the largest program; keeping the normal form brings it back.

<!-- changetour:plot kind="bar" x="Program" y="Before, Each time, Kept" -->
| Program | Before | Each time | Kept |
| --- | ---: | ---: | ---: |
| small | 1.2 ms | 1.4 ms | 1.2 ms |
| medium | 8.1 ms | 14.9 ms | 8.6 ms |
| large | 41 ms | 88 ms | 43 ms |

## 2. The core: concepts as types

A type constructor is a function on types. `Ap` applies one; `TypFun` is one.

<details open>
<summary><code>src/language/statics/Typ.re</code> · Two new cases</summary>

<!-- changetour:hunk file=src/language/statics/Typ.re highlights=new:14-15 summary="Two new cases" -->

```diff
@@ -8,10 +8,22 @@ module Typ = {
 [@deriving (show({with_path: false}), sexp, yojson)]
 type t =
   | Unknown(provenance)
   | Int
   | Float
   | Var(string)
+  | TypFun(string, t) // type a -> t
+  | Ap(t, t)          // F(a)
   | Arrow(t, t)
   | Sum(list((string, option(t))));
+
+/* Replaces a variable, and leaves alone what a binder hides. */
+let rec subst = (x: string, by: t, ty: t): t =>
+  switch (ty) {
+  | Var(y) => x == y ? by : ty
+  | TypFun(y, _) when x == y => ty
+  | TypFun(y, body) => TypFun(y, subst(x, by, body))
+  | Ap(f, a) => Ap(subst(x, by, f), subst(x, by, a))
+  | _ => map(subst(x, by), ty)
+  };
```

</details>

Substitution stops at a binder of the same name. What it does not do is rename: can `by` mention a name that `TypFun` binds here?

<details open>
<summary><code>src/language/statics/Typ.re</code> · Shadowing</summary>

<!-- changetour:hunk file=src/language/statics/Typ.re highlights=new:22-26 -->

```diff
@@ -8,10 +8,22 @@ module Typ = {
 [@deriving (show({with_path: false}), sexp, yojson)]
 type t =
   | Unknown(provenance)
   | Int
   | Float
   | Var(string)
+  | TypFun(string, t) // type a -> t
+  | Ap(t, t)          // F(a)
   | Arrow(t, t)
   | Sum(list((string, option(t))));
+
+/* Replaces a variable, and leaves alone what a binder hides. */
+let rec subst = (x: string, by: t, ty: t): t =>
+  switch (ty) {
+  | Var(y) => x == y ? by : ty
+  | TypFun(y, _) when x == y => ty
+  | TypFun(y, body) => TypFun(y, subst(x, by, body))
+  | Ap(f, a) => Ap(subst(x, by, f), subst(x, by, a))
+  | _ => map(subst(x, by), ty)
+  };
```

</details>

## 3. Tests

The tests cover shadowing, and say nothing about capture. Coverage by file:

<!-- changetour:plot kind="bar" x="File" y="Patch coverage" -->
| File | Patch coverage | Lines |
| --- | ---: | ---: |
| src/language/statics/Typ.re | 92.3% | 13 |
| src/language/statics/Kind.re | 61% | 44 |
| src/web/view/TypeView.re | 0% | 9 |

They run on every push; the time has stayed flat.

<!-- changetour:plot kind="line" x="Commit" y="Seconds" -->
| Commit | Seconds |
| --- | ---: |
| 1 | 12.1 |
| 2 | 12.4 |
| 3 | 19.0 |
| 4 | 12.6 |
| 5 | 12.2 |

<details open>
<summary><code>test/statics/Test_Typ.re</code> · subst</summary>

<!-- changetour:hunk file=test/statics/Test_Typ.re -->

```diff
@@ -40,5 +40,11 @@ let tests = [
   test_case("int", `Quick, () => check(Int, Int)),
+  test_case("subst stops at a binder", `Quick, () =>
+    check(
+      TypFun("a", Var("a")),
+      Typ.subst("a", Int, TypFun("a", Var("a"))),
+    )
+  ),
   test_case("sum", `Quick, () => check(sum, sum)),
 ];
```

</details>

## 4. The rest <!-- collapsed -->

Printing follows the cases of the type; nothing here needs a decision.

<details>
<summary><code>src/web/view/TypeView.re</code> · Printing</summary>

<!-- changetour:hunk file=src/web/view/TypeView.re -->

```diff
@@ -12,3 +12,5 @@ let rec view = (ty: Typ.t) =>
   | Int => text("Int")
+  | TypFun(x, t) => seq([text("type " ++ x ++ " -> "), view(t)])
+  | Ap(f, a) => seq([view(f), parens(view(a))])
   | Float => text("Float")
```

</details>

<!-- changetour:excluded-section -->

<!-- changetour:exclude file="src/language/term/Gen.re" reason="Written by the generator from the type above." -->
