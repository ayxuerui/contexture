import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildClaudePlugin, CLAUDE_PLUGIN_NAME, firstDifference, skillBody } from '../../src/core/plugin/build.js';
import { commandMapProblems, PLUGIN_COMMANDS, PLUGIN_DEFINITIONS, SECOND_OPINION_PLUGIN } from '../../src/core/plugin/commands.js';
import { MCP_SKILL_FILES, renderMcpSkills } from '../../src/core/skills.js';
import { CLI_VERSION } from '../../src/version.js';
import { makeTmpDir, type TmpDir } from '../helpers/tmp-store.js';

/**
 * publish-one-contexture-plugin D3 (harness-portability spec, *The committed
 * plugin is checked against the render*): the plugin the repository's
 * marketplace lists is what `ctxr plugin build` writes, byte for byte, at the
 * package's version. A pull request that changes a skill, the shared opening section or the
 * version without `npm run plugin` fails here, naming the first file that differs.
 */

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const COMMITTED = path.join(REPO, 'plugins', CLAUDE_PLUGIN_NAME);
const packageVersion = async (): Promise<string> => (JSON.parse(await readFile(path.join(REPO, 'package.json'), 'utf8')) as { version: string }).version;

describe('the committed plugin', () => {
  it('is the render, file for file and byte for byte (run `npm run plugin` when this fails)', async () => {
    expect(await firstDifference(buildClaudePlugin(await packageVersion()), COMMITTED)).toBeNull();
  });

  /** offer-the-second-opinion-on-its-own D6: every plugin the marketplace lists is checked, not the first alone. */
  it('holds for every declared plugin, each at the package version', async () => {
    for (const definition of PLUGIN_DEFINITIONS) {
      const dir = path.join(REPO, 'plugins', definition.name);
      expect(await firstDifference(buildClaudePlugin(await packageVersion(), definition), dir), definition.name).toBeNull();
      const manifest = JSON.parse(await readFile(path.join(dir, '.claude-plugin/plugin.json'), 'utf8')) as { name: string; version: string };
      expect(manifest).toMatchObject({ name: definition.name, version: await packageVersion() });
      // offer-the-plugins-in-chatgpt D2: ChatGPT reads the root manifest, which may not disagree.
      const openai = JSON.parse(await readFile(path.join(dir, 'plugin.json'), 'utf8')) as { name: string; version: string };
      expect({ name: openai.name, version: openai.version }, `${definition.name}: plugin.json`).toEqual({ name: manifest.name, version: manifest.version });
    }
  });

  it("carries the package's version, which the CLI reports", async () => {
    const manifest = JSON.parse(await readFile(path.join(COMMITTED, '.claude-plugin/plugin.json'), 'utf8')) as { name: string; version: string };
    expect(manifest.version).toBe(await packageVersion());
    expect(CLI_VERSION).toBe(await packageVersion());
    expect(manifest.name).toBe(CLAUDE_PLUGIN_NAME);
  });

  it('is listed by the repository marketplace, with the version left to the plugin', async () => {
    const marketplace = JSON.parse(await readFile(path.join(REPO, '.claude-plugin/marketplace.json'), 'utf8')) as {
      name: string;
      owner: { name: string };
      plugins: Record<string, unknown>[];
    };
    expect(marketplace.name).toBe('contexture');
    expect(marketplace.owner.name).toBe('contexture');
    expect(marketplace.plugins.map((p) => [p.name, p.source])).toEqual(PLUGIN_DEFINITIONS.map((d) => [d.name, `./plugins/${d.name}`]));
    expect(marketplace.plugins[0]).toMatchObject({ name: CLAUDE_PLUGIN_NAME, source: `./plugins/${CLAUDE_PLUGIN_NAME}` });
    expect(marketplace.plugins[1]).toMatchObject({ name: 'contexture-second-opinion', source: './plugins/contexture-second-opinion' });
    // A version here would be read before plugin.json's only when that one is missing; one place keeps them from disagreeing.
    for (const plugin of marketplace.plugins) expect(plugin).not.toHaveProperty('version');
  });
});

describe('the freshness comparison', () => {
  let tmp: TmpDir;
  let copy: string;
  beforeAll(async () => {
    tmp = await makeTmpDir('contexture-plugin-fresh-');
    copy = path.join(tmp.root, 'contexture');
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  const fresh = async (): Promise<void> => {
    await rm(copy, { recursive: true, force: true });
    await cp(COMMITTED, copy, { recursive: true });
  };

  it('fails naming the skill file when a skill changes and the plugin is not regenerated', async () => {
    await fresh();
    const skill = path.join(copy, 'skills/ctxr-capture/SKILL.md');
    await writeFile(skill, `${await readFile(skill, 'utf8')}\nAn edit to the template the plugin never saw.\n`);
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('skills/ctxr-capture/SKILL.md: differs from the build');
  });

  it('fails naming a file the build no longer writes, and one it writes that is missing', async () => {
    await fresh();
    await writeFile(path.join(copy, 'skills/ctxr-capture/notes.md'), 'stray\n');
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('skills/ctxr-capture/notes.md: on disk, but not in the build');
    await fresh();
    await rm(path.join(copy, 'LICENSE'));
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('LICENSE: in the build, but missing on disk');
  });

  it('fails naming the vendored file when a packaged craft skill changes and the plugin is not regenerated (publish-through-the-plugin D3)', async () => {
    await fresh();
    const skill = path.join(copy, 'skills/frontend-design/SKILL.md');
    await writeFile(skill, `${await readFile(skill, 'utf8')}\nA re-vendor the plugin never saw.\n`);
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('skills/frontend-design/SKILL.md: differs from the build');
    await fresh();
    await rm(path.join(copy, 'skills/eli5/LICENSE.txt'));
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('skills/eli5/LICENSE.txt: in the build, but missing on disk');
  });

  it('fails naming the second plugin\'s skill file when the skill changes and that plugin is not regenerated', async () => {
    const second = path.join(tmp.root, 'contexture-second-opinion');
    await rm(second, { recursive: true, force: true });
    await cp(path.join(REPO, 'plugins', SECOND_OPINION_PLUGIN.name), second, { recursive: true });
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION, SECOND_OPINION_PLUGIN), second)).toBeNull();
    const skill = path.join(second, 'skills/ctxr-second-opinion/SKILL.md');
    await writeFile(skill, `${await readFile(skill, 'utf8')}\nAn edit to the template the plugin never saw.\n`);
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION, SECOND_OPINION_PLUGIN), second)).toBe('skills/ctxr-second-opinion/SKILL.md: differs from the build');
  });

  it('fails naming the root plugin.json when it is left at another version, or missing (offer-the-plugins-in-chatgpt D1)', async () => {
    await fresh();
    const manifest = path.join(copy, 'plugin.json');
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(`"version": "${CLI_VERSION}"`, '"version": "0.0.1"'));
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('plugin.json: differs from the build');
    await rm(manifest);
    expect(await firstDifference(buildClaudePlugin(CLI_VERSION), copy)).toBe('plugin.json: in the build, but missing on disk');
  });

  it('fails on the manifest when only the version moves', async () => {
    await fresh();
    expect(await firstDifference(buildClaudePlugin('99.0.0'), copy)).toBe('.claude-plugin/plugin.json: differs from the build');
  });
});

/**
 * publish-one-contexture-plugin D5 (harness-portability spec, *The plugin's
 * commands open its skills*): each command is its skill's render under a
 * typed-shortcut description, and nothing else in its frontmatter.
 */
describe("the plugin's commands", () => {
  const plugin = buildClaudePlugin(CLI_VERSION);
  const skills = renderMcpSkills();

  it('are the nine the map declares, each opening a skill the plugin carries', () => {
    expect(PLUGIN_COMMANDS).toEqual({
      capture: 'ctxr-capture',
      ingest: 'ctxr-ingest-orchestration',
      research: 'ctxr-research',
      rollup: 'ctxr-rollup',
      mission: 'ctxr-mission',
      session: 'ctxr-session-lifecycle',
      submit: 'ctxr-submit',
      'second-opinion': 'ctxr-second-opinion',
      publish: 'ctxr-publish',
    });
    expect(commandMapProblems(PLUGIN_COMMANDS, [...MCP_SKILL_FILES])).toEqual([]);
    expect([...plugin.files.keys()].filter((f) => f.startsWith('commands/')).sort()).toEqual(Object.keys(PLUGIN_COMMANDS).map((c) => `commands/${c}.md`).sort());
  });

  it('fails naming the command when it maps to a skill the plugin does not carry', () => {
    expect(commandMapProblems({ ...PLUGIN_COMMANDS, land: 'ctxr-land' }, [...MCP_SKILL_FILES])).toEqual(['command land opens ctxr-land, which the plugin does not carry']);
  });

  it("carry their skill's render, then the person's arguments, under a description-only frontmatter worded as a typed shortcut", () => {
    for (const [command, skill] of Object.entries(PLUGIN_COMMANDS)) {
      const text = plugin.files.get(`commands/${command}.md`)!;
      const match = /^---\n([^]*?)\n---\n\n([^]*)\n\n(.*)\n$/.exec(text);
      expect(match, command).not.toBeNull();
      const [, head, body, last] = match as unknown as [string, string, string, string];
      expect(head.split('\n'), command).toEqual([`description: Typed shortcut for /contexture:${command}, which opens the ${skill} skill. A request in words loads ${skill} itself.`]);
      expect(head, command).not.toMatch(/: .*: /);
      expect(body, `${command}: body differs from ${skill}`).toBe(skillBody(skills.find((s) => s.file === skill)!.content));
      expect(last, command).toMatch(/\$ARGUMENTS$/);
    }
    // The spec's scenario, spelled out.
    expect(plugin.files.get('commands/submit.md')).toContain('opens the pull request against `<default branch>`');
  });
});
