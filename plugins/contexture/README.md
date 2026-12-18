# contexture

contexture's skills for working in a contexture store. A contexture store is a git repository of markdown
notes that a group of people keep together. The skills say how to capture material into the
store's inbox, file it into notes, find and propose connections between notes, keep rollups and the mission
current, make a page from the store, and submit a change for someone to approve.

## What you need

This plugin carries no connector. Add your store's connector once, as a custom connector at the address
your store's connect page gives (`<the store's address>/mcp`), and sign in through the store's own login.
Someone in two stores adds two connectors; the skills work with whichever contexture connector is
attached, and ask which store you mean when it is unclear.

The skills name each store setting by a placeholder such as `<inbox path>`. The connector's instructions
give your store's value for each one, so the same plugin serves every store.

## Commands in Claude

Claude also offers typed commands. Each one opens one skill, for when you would rather type it than ask in words:

- `/contexture:capture` opens `ctxr-capture`
- `/contexture:ingest` opens `ctxr-ingest-orchestration`
- `/contexture:research` opens `ctxr-research`
- `/contexture:rollup` opens `ctxr-rollup`
- `/contexture:mission` opens `ctxr-mission`
- `/contexture:session` opens `ctxr-session-lifecycle`
- `/contexture:submit` opens `ctxr-submit`
- `/contexture:second-opinion` opens `ctxr-second-opinion`
- `/contexture:publish` opens `ctxr-publish`

Text after a command is what the skill starts from, as in `/contexture:capture` followed by the material.
In ChatGPT, ask in words, or type `@` and pick the plugin or a skill.

## Install and update

Install `contexture` from the `ayxuerui/contexture` marketplace.

- **Claude:** open **Customize**, then **Plugins**. Choose **Add**, then **Add marketplace**, and enter
  `ayxuerui/contexture`. Turn on **Sync automatically**, and Claude installs each new release on its own.
- **ChatGPT, for a whole workspace:** an admin opens **Admin**, then **Plugins**, chooses **Add**, then
  **Import marketplace**, and enters `https://github.com/ayxuerui/contexture`. ChatGPT checks it for changes every day.
- **ChatGPT desktop app or Codex:** run `codex plugin marketplace add ayxuerui/contexture`, then
  `codex plugin add contexture@contexture`. Run `codex plugin marketplace upgrade` to update.

This is version 0.47.0, which matches the ctxr release it was built from. ChatGPT and Codex can also
pick up a skill changed since that release.
If a skill names a step your store's connector does not offer, your store's server runs an older ctxr; the
skill says so and skips that step.

## License

MIT. See `LICENSE`.

The plugin also carries `frontend-design` and `eli5`, the third-party skills that page-making uses for design and
explanation, unchanged and under their own licenses. Each skill's `LICENSE.txt` sits beside it, and
`THIRD_PARTY_NOTICES.md` names where each one came from.
