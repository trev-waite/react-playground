# Format

A formatter that keeps your line breaks. It lays out TypeScript, JavaScript, JSX and CSS from their syntax, and tidies whitespace in JSON, Markdown, YAML, HTML and SVG. It never wraps or joins lines, so a diff only shows lines whose layout was wrong.

One runtime dependency: `typescript`, whose parser it reads. TypeScript source, for Bun.

```sh
bun run format            # rewrite every file git tracks or would track
bun run format:check      # change nothing; exit 1 and name the first wrong line of each file
bun run format -- --json  # the same report as JSON: { checked, written, unformatted, failed }
bun run format -- src/a.ts src/b.css  # only these files
```

Exit codes: 0 when every file is formatted, 1 when a file is not formatted or could not be, 2 for an unknown option.

```ts
import { format, languageOf } from "@react-playground/format";

languageOf("Button.tsx"); // "code"; also "css", "text", or undefined for files it leaves alone
format("Button.tsx", "const a = {b:1,c:'x'}"); // 'const a = { b: 1, c: "x" };\n'
```

## What it decides

Code:

- **Indent:** two spaces per open bracket, measured from the line the bracket opened on. A statement that continues onto a new line gets two more. `else`, `catch`, `finally` and a chain of the same operator line up with what they continue.
- **Spaces:** one rule table (`src/space.ts`) for every pair of neighbouring tokens.
- **Punctuation:** double quotes unless single quotes need fewer escapes, a `;` after every statement, a trailing comma when the closing bracket sits on its own line, and no parentheses around a lone arrow parameter.
- **Blank lines:** at most one in a row, none just inside a bracket, and the file ends with one newline.

CSS gets the same indentation and blank-line rules. Other text loses trailing spaces (except in Markdown, where they mean a line break) and gains a final newline.

## What it refuses

A file with a syntax error is reported and left as it is. Before writing code, the formatter compares the syntax tree of the result with the original, covering every identifier, literal and JSX text. If they differ, it throws rather than change what the program does.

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
