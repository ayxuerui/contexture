import { Command, Option } from 'commander';
import * as catalogBuildCommand from './commands/catalog-build.js';
import * as catalogCheckCommand from './commands/catalog-check.js';
import * as catalogShowCommand from './commands/catalog-show.js';
import * as adaptersGenerateCommand from './commands/adapters-generate.js';
import * as archiveCommand from './commands/archive.js';
import * as doctorCommand from './commands/doctor.js';
import * as ingestCommand from './commands/ingest.js';
import * as landCommand from './commands/land.js';
import * as syncCommand from './commands/sync.js';
import * as lintCommand from './commands/lint.js';
import * as contextGatherCommand from './commands/context-gather.js';
import * as graphBuildCommand from './commands/graph-build.js';
import * as graphDiffCommand from './commands/graph-diff.js';
import * as entryAppendCommand from './commands/entry-append.js';
import * as graphQueryCommand from './commands/graph-query.js';
import * as initCommand from './commands/init.js';
import * as publishGatherCommand from './commands/publish-gather.js';
import * as publishCheckCommand from './commands/publish-check.js';
import * as publishUrlsCommand from './commands/publish-urls.js';
import * as publishNewCommand from './commands/publish-new.js';
import * as publishStampCommand from './commands/publish-stamp.js';
import * as pluginBuildCommand from './commands/plugin-build.js';
import * as reviewListCommand from './commands/review-list.js';
import * as secondOpinionCommand from './commands/second-opinion.js';
import * as secondOpinionServeCommand from './commands/second-opinion-serve.js';
import * as sharedStoresStatusCommand from './commands/shared-stores-status.js';
import * as sharedStoresSyncCommand from './commands/shared-stores-sync.js';
import * as sessionCaptureCommand from './commands/session-capture.js';
import * as sessionDiscardCommand from './commands/session-discard.js';
import * as sessionListCommand from './commands/session-list.js';
import * as sessionRebaseCommand from './commands/session-rebase.js';
import * as sessionStatusCommand from './commands/session-status.js';
import * as sessionSubmitCommand from './commands/session-submit.js';
import * as serveCommand from './commands/serve.js';
import * as sessionStartCommand from './commands/session-start.js';
import * as rollupGatherCommand from './commands/rollup-gather.js';
import * as rollupStaleCommand from './commands/rollup-stale.js';
import * as rollupWriteCommand from './commands/rollup-write.js';
import * as sourceAddAltCommand from './commands/source-add-alt.js';
import * as sourceCheckCommand from './commands/source-check.js';
import * as sourceHashCommand from './commands/source-hash.js';
import * as sourceStampCommand from './commands/source-stamp.js';
import type { CommandOutcome } from './core/command.js';
import type { Finding } from './core/envelope.js';
import { buildEnvelope } from './core/envelope.js';
import type { RunEnv } from './core/env.js';
import { ContextureError, NoStoreRootError } from './core/errors.js';
import { ExitCode } from './core/exit-codes.js';
import { createReporter } from './core/reporter.js';
import { openStore, openStoreMigrating, type Store } from './core/store.js';
import { resolveExistingRoot } from './core/root.js';
import * as updateCommand from './commands/update.js';
import * as verifyCommand from './commands/verify.js';
import * as versionCommand from './commands/version.js';
import { CLI_VERSION } from './version.js';

/**
 * Every registered top-level command name (excluding subcommand groups like
 * `note`), for tests to iterate over — so a later phase's command
 * automatically gets json-envelope-conformance coverage the moment it's
 * added here.
 */
export const COMMAND_NAMES = ['init', 'doctor', 'version'] as const;

interface GlobalOpts {
  root?: string;
  json?: boolean;
  input?: boolean;
}

interface CommanderErrorLike {
  code: string;
}

function isCommanderError(err: unknown): err is CommanderErrorLike {
  return typeof err === 'object' && err !== null && 'code' in err && typeof (err as CommanderErrorLike).code === 'string';
}

/** Merges parent-command globals (--root/--json/--no-input) with the current command's own RunEnv. */
function deriveRunEnv(env: RunEnv, cmd: Command): { runEnv: RunEnv; jsonMode: boolean; root: string | undefined } {
  const globalOpts = cmd.optsWithGlobals<GlobalOpts>();
  const jsonMode = Boolean(globalOpts.json);
  const runEnv: RunEnv = { ...env, noInput: env.noInput || globalOpts.input === false || jsonMode };
  return { runEnv, jsonMode, root: globalOpts.root };
}

/**
 * publish-one-contexture-plugin D1: the store a command that needs none opens
 * when one resolves, or undefined when none does. Only "no store root found" is
 * an absence; a store that resolves but cannot be opened fails as for any command.
 */
/**
 * second-opinion-start-and-fetch: a detached child runs on the lineup recorded when its run started, so it opens
 * no store; a store moved or reset meanwhile cannot fail it or change the models it asks.
 */
async function secondOpinionStore(runEnv: RunEnv, root: string | undefined, runFolder: string | undefined): Promise<Store | null> {
  if (runFolder !== undefined) return null;
  // offer-the-second-opinion-on-its-own D7: a lineup handed over by the server with no store is the whole lineup.
  if (secondOpinionCommand.handedLineup(runEnv.env) !== undefined) return null;
  return (await storeIfAny(runEnv, root)) ?? null;
}

async function storeIfAny(runEnv: RunEnv, root: string | undefined): Promise<Store | undefined> {
  try {
    resolveExistingRoot(runEnv, { root });
  } catch (err) {
    if (err instanceof NoStoreRootError) return undefined;
    throw err;
  }
  return openStore(runEnv, { root });
}

/**
 * Every command's shared preamble and postamble: run `body`, map a thrown
 * ContextureError (or, failing that, any unexpected error) to the right
 * exit code, build the --json envelope, and emit through Reporter exactly
 * once. This is the ONE place that mapping happens — no command implements
 * its own error-to-envelope translation.
 */
async function runCommand<TData>(
  commandName: string,
  env: RunEnv,
  jsonMode: boolean,
  body: () => Promise<CommandOutcome<TData>>,
): Promise<ExitCode> {
  const reporter = createReporter(env.io, jsonMode);
  try {
    const outcome = await body();
    const envelope = buildEnvelope({
      cliVersion: CLI_VERSION,
      command: commandName,
      storeRoot: outcome.storeRoot,
      schemaVersion: outcome.schemaVersion,
      findings: outcome.findings,
      data: outcome.data,
      exitCode: outcome.exitCode,
    });
    for (const notice of outcome.notices ?? []) reporter.warn(notice);
    reporter.emitResult(envelope, outcome.humanSummary);
    return outcome.exitCode;
  } catch (err) {
    if (err instanceof ContextureError) {
      const envelope = buildEnvelope({
        cliVersion: CLI_VERSION,
        command: commandName,
        storeRoot: null,
        schemaVersion: null,
        findings: [err.finding],
        data: null,
        exitCode: err.exitCode,
      });
      reporter.emitResult(envelope, `error: ${err.finding.message}`);
      return err.exitCode;
    }
    const message = err instanceof Error ? err.message : String(err);
    const finding: Finding = { code: 'internal_error', severity: 'error', message };
    const envelope = buildEnvelope({
      cliVersion: CLI_VERSION,
      command: commandName,
      storeRoot: null,
      schemaVersion: null,
      findings: [finding],
      data: null,
      exitCode: ExitCode.Internal,
    });
    reporter.emitResult(envelope, `error: ${message}`);
    return ExitCode.Internal;
  }
}

/**
 * The one testable seam for the whole CLI: given argv and an injected
 * RunEnv, returns the exit code it would have produced — no process-global
 * mutation, no real subprocess required for a unit test.
 */
/**
 * commander's own `.version()` writes through configureOutput's writeOut, which
 * this program routes to stderr so parser chatter can never contaminate --json
 * stdout. That is the one place a version query must NOT go, so the flag is
 * recognized ahead of parsing and dispatched to the same command path as the
 * subcommand (design.md D8) — one envelope, on stdout, and the two cannot drift.
 *
 * Only a bare global query is intercepted: a version flag alongside anything
 * other than the global output flags falls through to commander, which reports
 * it as the usage error it is.
 */
const VERSION_FLAGS = new Set(['--version', '-V']);
const GLOBAL_PASSTHROUGH_FLAGS = new Set(['--json', '--no-input']);

function isGlobalVersionRequest(argv: readonly string[]): boolean {
  if (!argv.some((arg) => VERSION_FLAGS.has(arg))) return false;
  return argv.every((arg) => VERSION_FLAGS.has(arg) || GLOBAL_PASSTHROUGH_FLAGS.has(arg));
}

/**
 * The deepest registered command an invocation reached, dot-joined — so a
 * rejected `ctxr session start --nope` still reports `session.start`.
 *
 * Walks the registered command tree rather than reading argv positionally, which
 * would be wrong in the case that matters: `publish new my-page --bogus` must
 * report `publish.new`, not name a page slug as though it were a command
 * (parser-errors-answer-in-the-envelope design.md D2).
 */
function commandPathFor(program: Command, argv: readonly string[]): string {
  const matched: string[] = [];
  let level: Command = program;

  for (const token of argv) {
    if (token.startsWith('-')) break;
    const next = level.commands.find((cmd) => cmd.name() === token || cmd.aliases().includes(token));
    if (next === undefined) break;
    matched.push(next.name());
    level = next;
  }

  return matched.join('.');
}

/** Accumulates a repeatable option's values — commander keeps only the last without it. */
function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/**
 * The command tree, built once per invocation. Exported so the MCP surface's
 * tool/command alignment check (serve-the-session-lifecycle-to-chat-apps D9)
 * reads the CLI's real command registry rather than a copy of it.
 */
export function buildProgram(env: RunEnv): { program: Command; state: { result: ExitCode } } {
  const program = new Command();
  program
    .name('ctxr')
    .exitOverride()
    .configureOutput({
      writeOut: (str: string) => env.io.stderr.write(str),
      writeErr: (str: string) => env.io.stderr.write(str),
    })
    .option('--root <path>', 'store root (overrides CONTEXTURE_STORE_ROOT)')
    .option('--json', 'emit machine-readable output')
    .option('--no-input', 'never prompt; fail loud instead of blocking');

  const state = { result: ExitCode.Ok as ExitCode };

  program
    .command('init')
    .description('create a new context store, or reconcile an existing one')
    .option('--profile <id>', 'shipped taxonomy profile id (para, zettelkasten, diataxis)')
    .option('--taxonomy <path>', 'path to a custom taxonomy definition file')
    .option('--harness <ids>', `comma-separated harness-generation adapters to target (${initCommand.SELECTABLE_HARNESS_IDS.join(', ')}), or "none"`)
    .action(async (cmdOpts: { profile?: string; taxonomy?: string; harness?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('init', runEnv, jsonMode, () =>
        initCommand.execute(runEnv, { root, profile: cmdOpts.profile, taxonomy: cmdOpts.taxonomy, harness: cmdOpts.harness }),
      );
    });

  program
    .command('doctor')
    .description('check the store for real invariant violations')
    .option('--staged', 'check staged changes only (used by the pre-commit hook)')
    .action(async (cmdOpts: { staged?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('doctor', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return doctorCommand.execute(runEnv, store, { staged: cmdOpts.staged });
      });
    });

  const entryCommand = program.command('entry').description('structured writes into a fenced region');

  entryCommand
    .command('append <path>')
    .description('append a line into a contexture:<region> fenced region, creating it if absent')
    .requiredOption('--region <name>', 'the region name')
    .requiredOption('--text <text>', 'the line to append')
    .action(async (notePath: string, cmdOpts: { region: string; text: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('entry.append', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return entryAppendCommand.execute(runEnv, store, { path: notePath, region: cmdOpts.region, text: cmdOpts.text });
      });
    });

  const catalogCommand = program.command('catalog').description('the curated, coverage-guaranteed note catalog');

  catalogCommand
    .command('build')
    .description('regenerate every catalog section, preserving authored glosses')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('catalog.build', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return catalogBuildCommand.execute(store);
      });
    });

  catalogCommand
    .command('check')
    .description('verify catalog coverage (and, with --stale, flag entries needing gloss review)')
    .option('--stale', 'also report entries whose note has changed since the gloss was confirmed')
    .action(async (cmdOpts: { stale?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('catalog.check', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return catalogCheckCommand.execute(store, { stale: cmdOpts.stale });
      });
    });

  catalogCommand
    .command('show')
    .description('print one catalog section')
    .requiredOption('--section <id>', 'the section id to print')
    .action(async (cmdOpts: { section: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('catalog.show', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return catalogShowCommand.execute(store, { section: cmdOpts.section });
      });
    });

  const contextCommand = program.command('context').description('the retrieval pass over the store');

  contextCommand
    .command('gather')
    .description('expand entry selectors through the built graph into a gloss-annotated, ordered candidate set — no query, no ranking')
    .option('--seed <path>', 'a note already in hand (repeatable)', collect, [] as string[])
    .option('--section <id>', 'every note a catalog section lists (repeatable)', collect, [] as string[])
    .option('--under <prefix>', 'every retrievable note under this path prefix (repeatable)', collect, [] as string[])
    .option('--entity <name>', 'every note linking to this entity (same enumeration as rollup gather; repeatable)', collect, [] as string[])
    .option('--hops <n>', 'how many graph hops to expand from the entry set', (v) => Number.parseInt(v, 10), 1)
    .option('--direction <dir>', 'expand along in, out, or both edge directions', 'both')
    .option('--type <name>', 'expand only along edges of one configured relation')
    .option('--max-notes <n>', 'cap the returned set; truncation is reported, never silent', (v) => Number.parseInt(v, 10))
    .action(async (cmdOpts: { seed: string[]; section: string[]; under: string[]; entity: string[]; hops: number; direction: string; type?: string; maxNotes?: number }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('context.gather', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return contextGatherCommand.execute(store, {
          seed: cmdOpts.seed,
          section: cmdOpts.section,
          under: cmdOpts.under,
          entity: cmdOpts.entity,
          hops: cmdOpts.hops,
          direction: cmdOpts.direction as 'in' | 'out' | 'both',
          type: cmdOpts.type,
          maxNotes: cmdOpts.maxNotes,
        });
      });
    });

  const graphCommand = program.command('graph').description('the wikilink graph derived from the store');

  graphCommand
    .command('build')
    .description('rebuild the graph artifact from every retrievable note')
    .option('--emit-records', 'also emit a stable per-note record list {id, path, gloss, hash}')
    .action(async (cmdOpts: { emitRecords?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.build', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphBuildCommand.execute(store, { emitRecords: cmdOpts.emitRecords });
      });
    });

  graphCommand
    .command('diff')
    .description('how the knowledge changed between two commits: notes, links, dangling links, inbound links, rollups and newly cited sources — read from git, writing nothing')
    .option('--since <ref>', 'compare from the merge base of this ref and the head (required)')
    .option('--until <ref>', 'the head commit to compare (default: HEAD)')
    .option('--format <form>', `the human output: ${graphDiffCommand.GRAPH_DIFF_FORMATS.join(' or ')} (markdown is the pull request's Knowledge changes block; not with --json)`)
    .action(async (cmdOpts: { since?: string; until?: string; format?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      const flags = { since: cmdOpts.since, until: cmdOpts.until, format: cmdOpts.format };
      // review-the-knowledge-diff (D9): `--format markdown` is the whole stdout — the
      // block rides as the human summary, which the reporter writes verbatim and alone.
      state.result = await runCommand('graph.diff', runEnv, jsonMode, async () => {
        graphDiffCommand.checkFlags(flags, jsonMode);
        const store = await openStore(runEnv, { root });
        return graphDiffCommand.execute(store, flags, jsonMode);
      });
    });

  const graphQueryCommandGroup = graphCommand.command('query').description('query the built graph');

  graphQueryCommandGroup
    .command('neighbors <node>')
    .description('list nodes reachable from <node> within --depth hops')
    .option('--depth <n>', 'hop count', (v) => Number.parseInt(v, 10), 1)
    .option('--direction <dir>', 'in, out, or both', 'both')
    .option('--type <name>', 'follow only edges of this type (a configured relation name, or link)')
    .action(
      async (
        node: string,
        cmdOpts: { depth: number; direction: 'in' | 'out' | 'both'; type?: string },
        cmd: Command,
      ) => {
        const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
        state.result = await runCommand('graph.query.neighbors', runEnv, jsonMode, async () => {
          const store = await openStore(runEnv, { root });
          return graphQueryCommand.executeNeighbors(store, {
            node,
            depth: cmdOpts.depth,
            direction: cmdOpts.direction,
            type: cmdOpts.type,
          });
        });
      },
    );

  graphQueryCommandGroup
    .command('path <from> <to>')
    .description('shortest path between two nodes, if one exists')
    .action(async (from: string, to: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.path', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executePath(store, { from, to });
      });
    });

  graphQueryCommandGroup
    .command('subgraph <ids...>')
    .description('the induced subgraph over the given node ids')
    .action(async (ids: string[], _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.subgraph', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executeSubgraph(store, { ids });
      });
    });

  graphQueryCommandGroup
    .command('hubs')
    .description('nodes with the most backlinks')
    .option('--top <n>', 'how many to list', (v) => Number.parseInt(v, 10), 10)
    .action(async (cmdOpts: { top: number }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.hubs', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executeHubs(store, { top: cmdOpts.top });
      });
    });

  graphQueryCommandGroup
    .command('clusters')
    .description('every positional cluster with its note count')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.clusters', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executeClusters(store, {});
      });
    });

  graphQueryCommandGroup
    .command('bridges')
    .description('notes that link into the most other clusters')
    .option('--top <n>', 'how many to list (default: the configured bridge limit)', (v) => Number.parseInt(v, 10))
    .action(async (cmdOpts: { top?: number }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.bridges', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executeBridges(store, { top: cmdOpts.top });
      });
    });

  graphQueryCommandGroup
    .command('orphans')
    .description('nodes with no links in or out')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('graph.query.orphans', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return graphQueryCommand.executeOrphans(store, {});
      });
    });

  program
    .command('ingest <path>')
    .description('retain a capture with its source identity, and cite it from the note it informed')
    .requiredOption('--into <note>', 'the note this material informed — new or existing; ingest never creates it')
    .requiredOption('--source-type <type>', 'the kind of source this material came from')
    .requiredOption('--source-id <id>', 'a stable identifier for this specific source')
    .action(async (capturePath: string, cmdOpts: { into: string; sourceType: string; sourceId: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('ingest', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return ingestCommand.execute(runEnv, store, {
          path: capturePath,
          into: cmdOpts.into,
          sourceType: cmdOpts.sourceType,
          sourceId: cmdOpts.sourceId,
        });
      });
    });

  const sourceCommand = program.command('source').description('source-identity dedupe, ahead of ingest');

  sourceCommand
    .command('hash <path>')
    .description('the canonicalized-content hash of a file')
    .action(async (notePath: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('source.hash', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sourceHashCommand.execute(runEnv, store, { path: notePath });
      });
    });

  sourceCommand
    .command('check <path>')
    .description('two-stage dedupe verdict: new, already-ingested, drift, alternate-source-match, or multiple-matches')
    .requiredOption('--source-id <id>', "the candidate material's source identifier")
    .action(async (notePath: string, cmdOpts: { sourceId: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('source.check', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sourceCheckCommand.execute(runEnv, store, { path: notePath, sourceId: cmdOpts.sourceId });
      });
    });

  sourceCommand
    .command('stamp <path>')
    .description('record source identity (and, by default, the current content hash) on a note directly')
    .requiredOption('--id <id>', 'the source identifier to record')
    .option('--hash <hash>', 'the content hash to record (default: computed from the note\'s current body)')
    .action(async (notePath: string, cmdOpts: { id: string; hash?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('source.stamp', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sourceStampCommand.execute(runEnv, store, { path: notePath, id: cmdOpts.id, hash: cmdOpts.hash });
      });
    });

  sourceCommand
    .command('add-alt <path>')
    .description('append an alternative source identity to an already-ingested note')
    .requiredOption('--id <id>', 'the alternative source identifier')
    .action(async (notePath: string, cmdOpts: { id: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('source.add-alt', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sourceAddAltCommand.execute(runEnv, store, { path: notePath, id: cmdOpts.id });
      });
    });

  program
    .command('lint')
    .description('health observations that never fail the run: orphans, broken links, uningested inbox material, catalog gaps')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('lint', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return lintCommand.execute(runEnv, store);
      });
    });

  program
    .command('archive <path>')
    .description('retire a note, or a folder of notes whole, to its same path beneath the archive destination via a single tracked rename, reporting every note that links to it')
    .action(async (notePath: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('archive', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return archiveCommand.execute(runEnv, store, { path: notePath });
      });
    });

  const rollupCommand = program.command('rollup').description('agent-facing gather, then a deterministic fenced write');

  rollupCommand
    .command('gather <entity>')
    .description('enumerate candidate source notes (notes linking to <entity>) for a rollup')
    .action(async (entity: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('rollup.gather', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return rollupGatherCommand.execute(runEnv, store, { entity });
      });
    });

  rollupCommand
    .command('write <entity>')
    .description('write agent-authored rollup content into a fenced region on <entity>')
    .requiredOption('--content-file <path>', 'a file containing the rollup text to write')
    .action(async (entity: string, cmdOpts: { contentFile: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('rollup.write', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return rollupWriteCommand.execute(runEnv, store, { entity, contentFile: cmdOpts.contentFile });
      });
    });

  rollupCommand
    .command('stale')
    .description('list entity notes whose backlinks moved past their last rollup timestamp')
    .option('--for <entity>', 'check only this entity')
    .action(async (cmdOpts: { for?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('rollup.stale', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return rollupStaleCommand.execute(runEnv, store, { for: cmdOpts.for });
      });
    });

  const publishCommand = program.command('publish').description('turn store content into a shareable page');

  publishCommand
    .command('gather')
    .description('resolve a subject (--under/--note/--entity) to its note set, and report the path a page for it belongs at')
    .option('--under <prefix>', 'every retrievable note under this path prefix')
    .option('--note <path>', 'exactly one note')
    .option('--entity <name>', 'every note linking to this entity (same enumeration as rollup gather)')
    .action(async (cmdOpts: { under?: string; note?: string; entity?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('publish.gather', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return publishGatherCommand.execute(runEnv, store, {
          under: cmdOpts.under,
          note: cmdOpts.note,
          entity: cmdOpts.entity,
        });
      });
    });

  publishCommand
    .command('new <slug>')
    .description('scaffold a page folder with a sibling README, and name the address it is served at and its lifespan — the slug may name a path of folders under the publish path — refusing a reserved or already-existing slug; with --disposable, a throwaway page at disposable/<today>-<slug>')
    .option('--disposable', 'scaffold a disposable page at disposable/<YYYY-MM-DD>-<slug>, dated today by the command (two-kinds-of-published-page)')
    .action(async (slug: string, cmdOpts: { disposable?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('publish.new', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return publishNewCommand.execute(store, { slug, disposable: cmdOpts.disposable === true });
      });
    });

  publishCommand
    .command('stamp <path>')
    .description("record the hash of the note a permanent page represents (its README's lead link) as a marker on that line — once; never overwrites a marker, and refuses a disposable page")
    .action(async (pagePath: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('publish.stamp', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return publishStampCommand.execute(store, { path: pagePath });
      });
    });

  publishCommand
    .command('check <path>')
    .description("the mechanized structural checks a published page must pass (no external references, viewport meta, print rule, provenance, sibling README, script syntax; a disposable page's shape; a permanent page's represented note and its hash), and the page's address and lifespan")
    .action(async (pagePath: string, _cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('publish.check', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return publishCheckCommand.execute(store, { path: pagePath });
      });
    });

  publishCommand
    .command('urls')
    .description('the addresses of every page a change set adds, modifies, moves or removes — the staged changes (--staged) or everything since a ref (--since) — for a pull request body to carry')
    .option('--staged', 'the staged changes')
    .option('--since <ref>', 'the changes since this ref, as a pull request against it would show')
    .action(async (cmdOpts: { staged?: boolean; since?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('publish.urls', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return publishUrlsCommand.execute(store, { staged: cmdOpts.staged === true, since: cmdOpts.since });
      });
    });

  const adaptersCommand = program.command('adapters').description('harness-generation and forge adapters');

  adaptersCommand
    .command('generate')
    .description('(re)generate every configured harness-generation adapter\'s output')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('adapters.generate', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return adaptersGenerateCommand.execute(runEnv, store);
      });
    });

  program
    .command('serve')
    .description('serve notes, catalog sections, the graph document, and published pages over HTTP (loopback by default), for reading in a browser')
    .option('--port <n>', 'port to bind (default: OS-assigned)', (v) => Number.parseInt(v, 10), 0)
    .option('--host <address>', 'address to bind — widening beyond the default exposes the server, with no requester filtering of its own, to whatever can reach that address', serveCommand.DEFAULT_HOST)
    .action(async (cmdOpts: { port: number; host: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('serve', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return serveCommand.execute(runEnv, store, { port: cmdOpts.port, host: cmdOpts.host });
      });
    });

  program
    .command('version')
    .description("report the installed ctxr version, where it is installed from, and (with --check) whether a newer release is published")
    .option('--check', 'resolve the latest published release and compare it against the installed one')
    .action(async (cmdOpts: { check?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode } = deriveRunEnv(env, cmd);
      state.result = await runCommand('version', runEnv, jsonMode, () =>
        versionCommand.execute(runEnv, { check: cmdOpts.check }),
      );
    });

  program
    .command('update')
    .description('bring every contexture-owned file in the store up to the installed version (docs, skills, hooks, adapter outputs)')
    .option('--worktree', 'work in a new worktree on a branch named for this release, never in this checkout; commits nothing')
    .action(async (cmdOpts: { worktree?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('update', runEnv, jsonMode, async () => {
        // The one command allowed past the schema gate on an older store (migrate-stores-on-update).
        const store = await openStoreMigrating(runEnv, { root });
        return cmdOpts.worktree
          ? updateCommand.executeInWorktree(runEnv, store)
          : updateCommand.execute(runEnv, store);
      });
    });

  program
    .command('verify')
    .description('exercise core store operations end to end, from an environment with no harness-specific state')
    .option('--portable', "verify the store's recorded commit in a disposable checkout, in a child process with no harness state reachable")
    .action(async (cmdOpts: { portable?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('verify', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return verifyCommand.execute(runEnv, store, { portable: cmdOpts.portable });
      });
    });

  program
    .command('land')
    .description('land a session pull request: check consent for its head, catch it up with the default branch, merge, confirm, sync the canonical clone, and remove the worktree')
    .argument('[pr]', 'the pull request number to land', (v) => Number.parseInt(v, 10))
    .option('--pending', 'land every open session pull request whose current head carries an approval from the approval page')
    .option('--confirm', 'the caller already has an explicit go for this pull request; land it without a recorded approval')
    .option('--session <session>', 'with --confirm: land every pull request of a session homed here (worktree name or branch), parts in mounted stores first, stopping at the first that does not land')
    .action(async (pr: number | undefined, cmdOpts: { pending?: boolean; confirm?: boolean; session?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('land', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return landCommand.execute(runEnv, store, { pr, pending: Boolean(cmdOpts.pending), confirm: Boolean(cmdOpts.confirm), session: cmdOpts.session });
      });
    });

  program
    .command('sync')
    .description("bring the canonical clone up to date with the forge's default branch by landing's fast-forward rule, leaving a clone with local work alone; with --every, keep doing so, mounts included")
    .option('--every <minutes>', 'keep running: every this many whole minutes, sync the canonical clone and then refresh the mounts as `ctxr shared-stores sync` does', (v) => Number(v))
    .action(async (cmdOpts: { every?: number }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('sync', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return syncCommand.execute(runEnv, store, cmdOpts.every === undefined ? {} : { every: cmdOpts.every });
      });
    });

  // serve-the-session-lifecycle-to-chat-apps D7, publish-one-contexture-plugin D1: the chat-app plugins, built from
  // the MCP render of the owned skills. contexture's own plugins need no store; in a store with `mcp`, its ChatGPT
  // plugin is written too.
  const pluginCommand = program.command('plugin').description("build contexture's plugins for Claude and ChatGPT, and a store's ChatGPT download with its MCP server");

  pluginCommand
    .command('build')
    .description("write contexture's plugins for Claude and ChatGPT (its skills, no connector) and, inside a store that declares mcp, the store's ChatGPT download with its connector, each as a directory and a zip archive")
    .option('--out <dir>', 'where to write them (default: .contexture/cache/plugin/ under the store root, or ./contexture-plugin/ outside a store)')
    .action(async (cmdOpts: { out?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('plugin.build', runEnv, jsonMode, async () => {
        const store = (await storeIfAny(runEnv, root)) ?? null;
        return pluginBuildCommand.execute(runEnv, store, { out: cmdOpts.out });
      });
    });

  const reviewCommand = program.command('review').description('read the decisions people made on session pull requests from the approval page');

  reviewCommand
    .command('list')
    .description('report each open session pull request with its decision state: awaiting, approved, changes-requested, needs-reapproval or blocked')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('review.list', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return reviewListCommand.execute(runEnv, store);
      });
    });

  // run-the-second-opinion-from-the-cli D1: the one command group that invokes a model CLI. Its options are
  // contexture's own; the model CLIs' flags stay inside src/core/second-opinion/. Inside a store it reads the
  // store's lineup (second-opinion-lineup-in-store-config D4); outside one it runs on the shipped lineup.
  const secondOpinionGroup = program
    .command('second-opinion')
    .description('a cross-model second opinion: the same plan or question sent to several model families in parallel (claude, gpt, gemini and, through OpenRouter, grok), each through its command-line tool or through OpenRouter as the lineup says')
    // second-opinion-through-openrouter: the route's variables are the operator's, so the help names them.
    .addHelpText(
      'after',
      [
        '',
        'Environment:',
        '  CTXR_SECOND_OPINION_<CLAUDE|GPT|GEMINI>_MODEL       run that critic\'s tool with this model, for this run; refused for a critic that goes through OpenRouter',
        '  OPENROUTER_API_KEY                                 the key for a critic answered through OpenRouter; where it is set, a critic with no via in the configuration goes through OpenRouter',
        '  CTXR_SECOND_OPINION_OPENROUTER_URL                 an address to use in place of OpenRouter\'s own',
      ].join('\n'),
    );
  const commonSecondOpinionOptions = (sub: Command): Command =>
    sub
      .option('--tier <tier>', 'strong (each family\'s frontier model, the default) or fast (each family\'s workhorse)')
      .option('--only <critics>', 'comma-separated critics to use, of those in the lineup (claude, gpt, gemini, grok); a critique or poll needs at least two')
      .option('--timeout <seconds>', 'per-CLI time limit in seconds (default 600)')
      .option('--require-confinement', 'stop before any model CLI starts unless each can run confined to a fresh home of its own; a run answered wholly through OpenRouter starts none');

  commonSecondOpinionOptions(
    secondOpinionGroup.command('preflight').description('check each model CLI answers, at the tier the run will use, and still accepts the flags this command passes'),
  ).action(async (cmdOpts: { tier?: string; only?: string; timeout?: string; requireConfinement?: boolean }, cmd: Command) => {
    const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
    state.result = await runCommand('second-opinion.preflight', runEnv, jsonMode, async () => secondOpinionCommand.executePreflight(runEnv, await secondOpinionStore(runEnv, root, undefined), cmdOpts));
  });

  commonSecondOpinionOptions(
    secondOpinionGroup.command('critique').description('send a written plan to the critics, each on a different model family and reviewing in four roles, and write anonymised letters and a manifest'),
  )
    .option('--plan-file <path>', 'the plan to critique (default: read from stdin)')
    .option('--out <dir>', 'where to write the critiques and the manifest (default: a new temporary directory)')
    .option('--seed <n>', 'seed the letter assignment, for a reproducible mapping')
    .option('--print', 'print each critique, then the letter table, on stdout and write no files')
    .option('--detach', 'start the critique in the background, print its run id and return; fetch it with second-opinion result')
    .addOption(new Option('--run-folder <dir>').hideHelp())
    .action(async (cmdOpts: { tier?: string; only?: string; timeout?: string; requireConfinement?: boolean; planFile?: string; out?: string; seed?: string; print?: boolean; detach?: boolean; runFolder?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('second-opinion.critique', runEnv, jsonMode, async () => secondOpinionCommand.executeCritique(runEnv, await secondOpinionStore(runEnv, root, cmdOpts.runFolder), cmdOpts));
    });

  commonSecondOpinionOptions(
    secondOpinionGroup.command('poll').description('send one question to the same model families, optionally answered through two or three taste lenses'),
  )
    .option('--prompt-file <path>', 'the question and its options (default: read from stdin)')
    .option('--out <dir>', 'where to write the answers and the manifest (default: a new temporary directory)')
    .option('--lens <lenses>', 'two or three comma-separated taste lenses: built-in names or Name:description')
    .option('--no-wrap', 'send the question as written, without the answer scaffold')
    .option('--print', 'print each answer on stdout and write no files')
    .option('--detach', 'start the poll in the background, print its run id and return; fetch it with second-opinion result')
    .addOption(new Option('--run-folder <dir>').hideHelp())
    .action(async (cmdOpts: { tier?: string; only?: string; timeout?: string; requireConfinement?: boolean; promptFile?: string; out?: string; lens?: string; wrap: boolean; print?: boolean; detach?: boolean; runFolder?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('second-opinion.poll', runEnv, jsonMode, async () => secondOpinionCommand.executePoll(runEnv, await secondOpinionStore(runEnv, root, cmdOpts.runFolder), cmdOpts));
    });

  // second-opinion-start-and-fetch: fetch a detached critique or poll, waiting a bounded time for it.
  secondOpinionGroup
    .command('result')
    .description('fetch a detached critique or poll: its answers once it has finished, or that it is still running')
    .argument('<run>', 'the run id that --detach printed')
    .option('--wait <seconds>', `how long to wait for the run to finish before answering (default ${secondOpinionCommand.DEFAULT_RESULT_WAIT_SECONDS})`)
    .action(async (run: string, cmdOpts: { wait?: string }, cmd: Command) => {
      const { runEnv, jsonMode } = deriveRunEnv(env, cmd);
      state.result = await runCommand('second-opinion.result', runEnv, jsonMode, async () => secondOpinionCommand.executeResult(runEnv, run, cmdOpts));
    });

  // offer-the-second-opinion-on-its-own D7: a server for the second opinion alone. It opens no store, wherever it is started.
  secondOpinionGroup
    .command('serve')
    .description('serve the second opinion to chat apps over HTTP (loopback by default), without a store: sign-in, the four second-opinion tools and a connect page, with the people and the lineup read from a file')
    .requiredOption('--config <file>', "the server's file: base_url, identity, members, and optionally second_opinion (the lineup)")
    .option('--port <n>', 'port to bind (default: OS-assigned)', (v) => Number.parseInt(v, 10), 0)
    .option('--host <address>', 'address to bind — widening beyond the default exposes the server to whatever can reach that address; put an access proxy in front', secondOpinionServeCommand.DEFAULT_HOST)
    .option('--state-dir <dir>', "where the server keeps its sign-in signing key (default: ctxr/second-opinion-serve under the user's state directory)")
    .action(async (cmdOpts: { config: string; port: number; host: string; stateDir?: string }, cmd: Command) => {
      const { runEnv, jsonMode } = deriveRunEnv(env, cmd);
      state.result = await runCommand('second-opinion.serve', runEnv, jsonMode, () => secondOpinionServeCommand.execute(runEnv, cmdOpts));
    });

  const sharedStoresCommand = program.command('shared-stores').description('the stores this store mounts under shared/');

  sharedStoresCommand
    .command('sync')
    .description('clone each declared mount that is missing and fast-forward the others, leaving any with local work alone')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('shared-stores.sync', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sharedStoresSyncCommand.execute(runEnv, store);
      });
    });

  sharedStoresCommand
    .command('status')
    .description('report each declared mount: present, a store, branch, commit, uncommitted changes — no writes, no network')
    .action(async (_cmdOpts: object, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('shared-stores.status', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sharedStoresStatusCommand.execute(runEnv, store);
      });
    });

  const sessionCommand = program.command('session').description('manage session worktrees');

  sessionCommand
    .command('start')
    .description('create a new session worktree off a freshly fetched default branch')
    .argument('[label]', 'a short name for what the session is for — becomes part of the branch and worktree name')
    .option('--joins <session>', 'run inside a mounted store: start a session that belongs to this live session of the store that mounts it (worktree name or branch)')
    .action(async (label: string | undefined, cmdOpts: { joins?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.start', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionStartCommand.execute(runEnv, store, { label, ...(cmdOpts.joins === undefined ? {} : { joins: cmdOpts.joins }) });
      });
    });

  sessionCommand
    .command('capture')
    .description('apply an approved end-of-session capture proposal: create or append notes')
    .requiredOption('--proposal <path>', 'a YAML file of approved note items')
    .action(async (cmdOpts: { proposal: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.capture', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionCaptureCommand.execute(store, cmdOpts);
      });
    });

  sessionCommand
    .command('list')
    .description("list active session worktrees, each with its uncommitted state and commits ahead, read locally")
    .option('--review', "also read each session's open pull request and, when the store declares change_approval, its decision state from the forge")
    .action(async (cmdOpts: { review?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.list', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionListCommand.execute(runEnv, store, { review: Boolean(cmdOpts.review) });
      });
    });

  // bring-the-session-lifecycle-into-the-cli D3: the lifecycle's mechanical steps, shared with the MCP surface.
  sessionCommand
    .command('status')
    .description('re-scan a session: its uncommitted changes, the diff stat of committed and uncommitted work, and its commits ahead of the default branch')
    .argument('[session]', 'the session worktree\'s directory name, as `session list` prints it (default: the session containing the working directory)')
    .option('--diff', 'also print the unified diff of uncommitted work')
    .action(async (session: string | undefined, cmdOpts: { diff?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.status', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionStatusCommand.execute(runEnv, store, { session, diff: Boolean(cmdOpts.diff) });
      });
    });

  sessionCommand
    .command('submit')
    .description('stage a session\'s changes outside derived paths, gate on doctor, commit, name the branch, push, and open or update its pull request with the Pages and Knowledge changes sections appended')
    .argument('<session>', 'the session worktree\'s directory name, as `session list` prints it')
    .requiredOption('--branch <name>', 'the branch name the pull request carries; the session\'s branch is renamed to it')
    .requiredOption('--message <msg>', 'the commit message')
    .requiredOption('--title <title>', 'the pull request title')
    .option('--body <body>', 'the pull request body: why, what changed, route, verification and follow-ups')
    .option('--body-file <path>', 'read the pull request body from a file instead')
    .action(async (session: string, cmdOpts: { branch: string; message: string; title: string; body?: string; bodyFile?: string }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.submit', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionSubmitCommand.execute(runEnv, store, { session, ...cmdOpts });
      });
    });

  sessionCommand
    .command('rebase')
    .description('fetch the default branch and rebase a session onto it, reporting each conflicting path with both sides')
    .argument('<session>', 'the session worktree\'s directory name, as `session list` prints it')
    .option('--continue', 'stage the resolved paths and continue the rebase')
    .option('--abort', 'abort the rebase and restore the session as it was')
    .action(async (session: string, cmdOpts: { continue?: boolean; abort?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.rebase', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionRebaseCommand.execute(runEnv, store, { session, continue: cmdOpts.continue, abort: cmdOpts.abort });
      });
    });

  sessionCommand
    .command('discard')
    .description('remove a session worktree and its local branch, refusing uncommitted or unpushed work unless forced')
    .argument('<session>', 'the session worktree\'s directory name, as `session list` prints it')
    .option('--force', 'discard uncommitted changes and commits the remote branch lacks')
    .option('--close-pull-request', 'also close the session\'s open pull request')
    .action(async (session: string, cmdOpts: { force?: boolean; closePullRequest?: boolean }, cmd: Command) => {
      const { runEnv, jsonMode, root } = deriveRunEnv(env, cmd);
      state.result = await runCommand('session.discard', runEnv, jsonMode, async () => {
        const store = await openStore(runEnv, { root });
        return sessionDiscardCommand.execute(runEnv, store, { session, force: cmdOpts.force, closePullRequest: cmdOpts.closePullRequest });
      });
    });

  return { program, state };
}

export async function run(argv: readonly string[], env: RunEnv): Promise<ExitCode> {
  if (isGlobalVersionRequest(argv)) {
    const jsonMode = argv.includes('--json');
    const runEnv: RunEnv = { ...env, noInput: env.noInput || argv.includes('--no-input') || jsonMode };
    return runCommand('version', runEnv, jsonMode, () => versionCommand.execute(runEnv));
  }

  const { program, state } = buildProgram(env);

  try {
    await program.parseAsync(argv as string[], { from: 'user' });
  } catch (err) {
    if (isCommanderError(err)) {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') {
        return ExitCode.Ok;
      }

      // commander has ALREADY written this message through configureOutput above,
      // so nothing is written here: the human line belongs on stderr exactly once
      // (design.md D4). The envelope is built here rather than routed through
      // runCommand because a parse failure has no command body to wrap (D1), and
      // --json is read from raw argv because no parse completed to read it from (D5).
      const jsonMode = argv.includes('--json');
      if (jsonMode) {
        const message = (err instanceof Error ? err.message : String(err)).replace(/^error: /, '');
        const finding: Finding = {
          code: 'cli.usage',
          severity: 'error',
          message,
          details: { commander_code: err.code.replace(/^commander\./, '') },
        };
        const envelope = buildEnvelope({
          cliVersion: CLI_VERSION,
          command: commandPathFor(program, argv),
          storeRoot: null,
          schemaVersion: null,
          findings: [finding],
          data: null,
          exitCode: ExitCode.Usage,
        });
        createReporter(env.io, true).emitResult(envelope, message);
      }
      return ExitCode.Usage;
    }
    throw err;
  }

  return state.result;
}
