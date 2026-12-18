# Tasks

## 1. The ChatGPT manifest

- [x] 1.1 Add `templates/plugin/openai-plugin.json` and `templates/plugin/second-opinion-openai-plugin.json`: the Agent Plugins schema, name, version, description, author, homepage, repository, license, keywords, and `extensions.com.openai.interface` with the display name, short and long description, developer name, category and website
- [x] 1.2 Name each template in its `PluginDefinition` and write it as root `plugin.json` in `buildClaudePlugin`
- [x] 1.3 Refuse `mcp.json` and `.app.json` in a published plugin, beside the `.mcp.json` refusal, without refusing the store archive's `mcp.json`
- [x] 1.4 Extend `test/unit/plugin-build.test.ts` and `test/unit/plugin-committed.test.ts` with the delta's scenarios; `npx vitest run test/unit/plugin-build.test.ts` exits 0

## 2. Text both apps show

- [x] 2.1 Reword the marketplace file and both plugin README templates so shared text names neither app; give install and update steps for each, and say the typed commands are Claude's
- [x] 2.2 Run `npm run plugin`; `npx vitest run test/unit/plugin-committed.test.ts` exits 0

## 3. The connect pages and documentation

- [x] 3.1 Rewrite the ChatGPT steps of `page.html` and `second-opinion-page.html`: the three routes in D4's order, the current steps for a custom connector, and the one-copy warning
- [x] 3.2 Extend the connect-page tests for both servers; `npx vitest run test/integration/serve-command.test.ts test/integration/mcp-serve.test.ts test/unit/second-opinion-serve.test.ts` exits 0
- [x] 3.3 Update `README.md` (installing, the connect page, building) and the release section of `CONTRIBUTING.md`; `grep -n "no marketplace on personal plans" README.md` finds nothing

## 4. Check it in the apps

- [x] 4.1 With an empty `CODEX_HOME`, add the working tree as a marketplace and install both plugins: `codex plugin list` shows both installed at the package's version, and `claude plugin validate` exits 0 on the repository and both plugins
- [ ] 4.2 (Operator) Import the branch as a marketplace in a ChatGPT workspace: the import report shows both plugins with no error, neither is marked **Desktop only**, and on the web a chat with `contexture` selected and a store's connector attached answers a question from that store. Record the result here
- [x] 4.3 `npm run typecheck && npm test` exits 0 and `openspec validate offer-the-plugins-in-chatgpt --strict` passes
