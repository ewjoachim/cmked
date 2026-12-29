# cmked

Review Markdown files in a GitLab repository, Google Docs style, and keep every comment and suggestion in the file itself as [CriticMarkup](https://github.com/CriticMarkup/CriticMarkup-toolkit).

Use it at <https://joachim.jablon.fr/cmked/>.

- Sign in with GitLab, pick a project and a branch (or start a new one), then a file.
- Select text to comment, suggest a replacement or suggest a deletion; type at the cursor to suggest an insertion.
- Accept or reject suggestions from the margin; reply to comments. Step through them with ⌥↑ / ⌥↓.
- Each mark records who made it and when: `{++new text++}{author=Name time=1798208021}`.
- Saving commits the file to the branch, by hand (⌘S) or automatically a few seconds after your last change. If someone else changed the file in the meantime, you choose whether to overwrite it or load their version.
- When the review is done, open the merge request on GitLab from the link in the top bar.
- Markdown is parsed with [mdast-util-from-markdown](https://github.com/syntax-tree/mdast-util-from-markdown) (remark's parser), with front matter and footnotes. As in Obsidian, single line breaks are kept.
- Settings: your name, serif/sans reading font, text size, light/dark/auto theme.

It's a static site: GitLab sign-in uses OAuth with PKCE straight from the browser, and the access token stays in the browser.

## Development

Requires Node 22.18 or later, and a GitLab OAuth application (non-confidential, scope `api`) whose redirect URIs include `http://127.0.0.1:5180/`. Put its application ID in `.env.local`:

```sh
echo VITE_GITLAB_CLIENT_ID=… > .env.local
npm install
npm run dev        # http://127.0.0.1:5180
npm test           # vitest
npm run typecheck  # svelte-check
```

Pushing to `main` deploys to GitHub Pages; the build reads the application ID from the `GITLAB_CLIENT_ID` variable of the repository's `production` environment.
