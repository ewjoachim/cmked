# cmked

Review Markdown files in the browser, Google Docs style, and keep every comment and suggestion in the file itself as [CriticMarkup](https://github.com/CriticMarkup/CriticMarkup-toolkit).

- Select text to comment, suggest a replacement or suggest a deletion; type at the cursor to suggest an insertion.
- Accept or reject suggestions from the margin, one by one or all at once; reply to comments.
- Each mark records who made it and when: `{++new text++}{author=Name time=1798208021}`.
- Markdown is parsed with [mdast-util-from-markdown](https://github.com/syntax-tree/mdast-util-from-markdown) (remark's parser), with front matter and footnotes. As in Obsidian, single line breaks are kept.
- Light/dark themes, serif/sans reading fonts.
- Changes are saved to disk as you make them. If the file changes on disk in the meantime, you choose whether to overwrite it or reload it.

## Usage

Requires Node 22.18 or later.

```sh
npm install
npm start -- path/to/folder
```

This serves the Markdown files in that folder on `http://127.0.0.1:5173` and opens it in your default browser (`BROWSER=firefox npm start -- …` to pick one).

## Development

```sh
npm test           # parser tests (vitest)
npm run typecheck
```
