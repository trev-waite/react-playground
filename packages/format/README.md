# Format

A formatter that keeps your line breaks. It lays out TypeScript, JavaScript, JSX and CSS from their syntax, tidies whitespace in JSON, and ends Markdown, YAML, HTML and SVG with a newline. It never wraps or joins lines, so a diff only shows lines whose layout was wrong.

One runtime dependency: `typescript`, whose parser it reads. TypeScript source, for Bun.

```sh
bun run format            # rewrite every file git tracks or would track
bun run format:check      # change nothing; exit 1 and name the first wrong line of each file
bun run format -- --json  # the same report as JSON: { checked, written, unformatted, failed }
bun run format -- src/a.ts styles/  # only these files and folders; outside git, only named files
```

Exit codes:

- 0: every file is formatted.
- 1: a file is not formatted, or could not be read or laid out. A missing file shows in `failed`.
- 2: an unknown option; a root `package.json` that is not JSON, or whose `format` is not an object with a list of globs as its `ignore`; or, outside a git repo, no files or a folder named, since nothing there says which files are the project's.

```ts
import { format, languageOf } from "@react-playground/format";

languageOf("Button.tsx"); // "code"; also "css", "text", or undefined for files it leaves alone
format("Button.tsx", "const a = {b:1,c:'x'}"); // 'const a = { b: 1, c: "x" };\n'
```

## What it decides

Code:

- **Indent:** two spaces per open bracket, measured from the line the bracket opened on. A template's `${` and `}` count as brackets. A statement that continues onto a new line gets two more. `else`, `catch`, `finally` and a chain of the same operator line up with what they continue.
- **Spaces:** one rule table (`src/space.ts`) for every pair of neighbouring tokens.
- **Punctuation:** double quotes unless single quotes need fewer escapes, a `;` after every statement, a trailing comma when the closing bracket sits on its own line, and no parentheses (nor trailing comma) around a lone arrow parameter that sits on one line with them. No comma follows a rest element, including in an assignment pattern such as `[a, ...rest] = list`.
- **Spaces that matter stay:** two tokens that would read as one when joined, such as `+ +x` or `1 .toString()`, keep their space.
- **Blank lines:** at most one in a row, none just inside a bracket, and the file ends with one newline.

CSS gets the same indentation and blank-line rules. Only spaces and tabs in code are trimmed: a no-break space is part of a name, and so is a space after a backslash. A hex escape such as `\61` keeps the space that ends it, and when a line break ends one, the next line stays as written, since its leading spaces are a combinator. A line that starts inside a comment or a string is the author's text and stays as written, blank lines and trailing spaces too. JSON loses trailing spaces and extra blank lines.

A line or paragraph separator (U+2028, U+2029) ends a line as JavaScript reads it: it ends a `//` comment, and the layout writes it as a line break. Inside a string it stays.

In Markdown, YAML, HTML and SVG, whitespace can be content: a code fence, a block scalar and its kept final blank lines, a `<pre>`, a Markdown hard break. They only gain a final newline if they lack one.

The inside of a block comment is the author's text too, trailing spaces included. Its later lines move with its first, so they keep their shape relative to it, and code after it on its last line is indented from where that line moved to.

## What it refuses

A file with a syntax error is reported and left as it is. Before writing code, the formatter compares the syntax tree of the result with the original. The comparison covers:

- every node's kind and the slot it fills in its parent, so a `for`'s condition never becomes its increment;
- every identifier, literal and JSX text, a template's raw text, and a directive's exact spelling;
- every operator, keyword and flag a node holds, such as `++`, `const`, `with` on an import's attributes, `import type`, or `export =`.

If they differ, it throws rather than change what the program does. It also refuses a file whose `\r\n` line endings fall inside a value, such as a JSX attribute: writing `\n` endings would change that value.

## Config

The root `package.json` may list files to leave alone, such as generated code:

```json
{ "format": { "ignore": ["generated/**"] } }
```

## Tests

- `golden.test.ts`: one snapshot per rule.
- `properties.test.ts`: laws over every file in the repo. Formatting twice changes nothing, the count of non-blank lines never changes, and output does not depend on how the input was spaced or indented (random whitespace damage gives the same result).
- `cli.e2e.test.ts`: the command in a scratch git repo.
- `architecture.test.ts`: the package's imports, dependencies and public API.
