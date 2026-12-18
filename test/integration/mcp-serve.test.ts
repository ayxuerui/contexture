import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { renderMcpSkills } from '../../src/core/skills.js';
import { CLI_VERSION } from '../../src/version.js';
import { makeApprovalStore, type ApprovalStore } from '../helpers/approval-store.js';
import { makeTestSigner } from '../helpers/identity-keys.js';
import { runCliBackground, stopCliBackground } from '../helpers/run-cli.js';

const BASE = 'https://ctx-a.example.test';
const ISSUER = 'https://ctx-a.cloudflareaccess.example.test';
const AUDIENCE = 'aud-1';
const HEADER = 'cf-access-jwt-assertion';
const REDIRECT = 'https://client.example/callback';
const MCP_BLOCK = 'mcp:\n  readers: ["@example.com"]\n  capturers: ["a@example.com"]\n';

const signer = makeTestSigner();
let jwksServer: Server;
let jwksUrl: string;

beforeAll(async () => {
  jwksServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(signer.jwks));
  });
  await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
  jwksUrl = `http://127.0.0.1:${(jwksServer.address() as { port: number }).port}/certs`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => jwksServer.close(() => resolve()));
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** node:http rather than fetch: fetch refuses to send an Origin header of our choosing. */
function http(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: opts.method ?? 'GET', headers: opts.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}

/** The same request, with the body kept as bytes: an archive is not UTF-8. */
function download(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const assertion = (email: string) => signer.token({ iss: ISSUER, aud: [AUDIENCE], email });

async function withServer(store: ApprovalStore, body: (url: string, stderr: () => string) => Promise<void>): Promise<void> {
  const { child, firstLine } = await runCliBackground(['serve', '--port', '0', '--json'], { cwd: store.root, env: store.env });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  try {
    await body((JSON.parse(firstLine) as { data: { url: string } }).data.url, () => stderr);
  } finally {
    await stopCliBackground(child);
  }
}

async function signIn(url: string, email: string): Promise<string> {
  const registration = await http(new URL('/register', url).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Test client' }),
  });
  expect(registration.status).toBe(201);
  const clientId = (JSON.parse(registration.body) as { client_id: string }).client_id;
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: `${BASE}/mcp`,
  });
  const consent = await http(new URL(`/authorize?${params.toString()}`, url).toString(), { headers: { [HEADER]: assertion(email) } });
  expect(consent.status).toBe(200);
  expect(consent.body).toContain(email);
  params.set('decision', 'allow');
  const confirmed = await http(new URL('/authorize', url).toString(), {
    method: 'POST',
    headers: { [HEADER]: assertion(email), Origin: BASE, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  expect(confirmed.status).toBe(302);
  const code = new URL(confirmed.headers.location as string).searchParams.get('code')!;
  const token = await http(new URL('/token', url).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier }).toString(),
  });
  expect(token.status).toBe(200);
  return (JSON.parse(token.body) as { access_token: string }).access_token;
}

async function rpc(url: string, token: string, method: string, params?: unknown): Promise<{ status: number; json: { result?: Record<string, unknown>; error?: { code: number } } }> {
  const reply = await http(new URL('/mcp', url).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }),
  });
  return { status: reply.status, json: reply.body === '' ? {} : JSON.parse(reply.body) };
}

async function approvalStore(withMcp: boolean): Promise<ApprovalStore> {
  const store = await makeApprovalStore({ baseUrl: BASE, identity: { issuer: ISSUER, audience: AUDIENCE, jwksUrl } });
  if (withMcp) {
    await writeFile(path.join(store.root, 'contexture.yaml'), `${await readFile(path.join(store.root, 'contexture.yaml'), 'utf8')}${MCP_BLOCK}`);
    await store.git(['commit', '-qam', 'declare mcp', '--no-verify']);
    await store.git(['push', '-q', '--no-verify', 'origin', 'main']);
  }
  return store;
}

describe('the MCP surface of ctxr serve (real CLI, fake forge, real signatures)', () => {
  it('signs a member in through the verified identity, serves find, and turns a capture into a session pull request', async () => {
    const store = await approvalStore(true);
    try {
      await store.advanceMain({ 'projects/kestrel.md': '# Kestrel\n\nThe Kestrel launch moved to March.\n' }, 'add kestrel', { catalogued: true });
      await withServer(store, async (url, stderr) => {
        const meta = await http(new URL('/.well-known/oauth-authorization-server', url).toString());
        expect(meta.status).toBe(200);
        expect(JSON.parse(meta.body)).toMatchObject({ issuer: BASE, registration_endpoint: `${BASE}/register` });

        const anonymous = await rpc(url, '', 'tools/list');
        expect(anonymous.status).toBe(401);

        const token = await signIn(url, 'a@example.com');
        const init = await rpc(url, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
        expect(init.json.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'contexture' } });
        // publish-one-contexture-plugin D2 (remote-access spec, *The server instructions give this store's values*).
        const instructions = (init.json.result as { instructions: string }).instructions;
        expect(instructions).toContain('## This store');
        expect(instructions).toContain('- `<inbox path>`: `raw/inbox/`');
        expect(instructions).toContain('- `<log path>`: `log.md`');
        expect(instructions).toContain(`This server runs ctxr ${CLI_VERSION}.`);

        const tools = (await rpc(url, token, 'tools/list')).json.result as { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
        expect(tools.tools.map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
          ['find', true],
          ['gather', true],
          ['Read', true],
          ['Grep', true],
          ['Glob', true],
          ['capture', false],
          ['ctxr', true],
          // offer-the-second-opinion-on-its-own D1: a store that names no list leaves the review with its readers.
          ['second_opinion_preflight', false],
          ['second_opinion_critique', false],
          ['second_opinion_poll', false],
          ['second_opinion_result', true],
        ]);

        // serve-the-session-lifecycle-to-chat-apps D4: the runner spawns the server's own built CLI against the served commit.
        const ran = (await rpc(url, token, 'tools/call', { name: 'ctxr', arguments: { args: ['doctor', '--json'] } })).json.result as {
          isError: boolean;
          structuredContent: { exit_code: number; ran_against: { commit: string } };
        };
        expect(ran.isError).toBe(false);
        expect(ran.structuredContent).toMatchObject({ exit_code: 0, ran_against: { commit: await store.git(['rev-parse', 'origin/main']) } });

        const found = (await rpc(url, token, 'tools/call', { name: 'find', arguments: { text: 'kestrel' } })).json.result as {
          isError: boolean;
          structuredContent: { notes: { path: string; url: string }[]; store: { head: string } };
        };
        expect(found.isError).toBe(false);
        expect(found.structuredContent.notes.map((n) => n.path)).toEqual(['projects/kestrel.md']);
        expect(found.structuredContent.notes[0]!.url).toBe(`${BASE}/notes/projects/kestrel.md`);
        expect(found.structuredContent.store.head).toBe(await store.git(['rev-parse', 'origin/main']));

        const captured = (await rpc(url, token, 'tools/call', { name: 'capture', arguments: { title: 'Call', body: 'Notes as written.', source_type: 'meeting' } })).json.result as {
          isError: boolean;
          structuredContent: { saved: boolean; path: string; pull_request: { number: number }; approval_url: string };
        };
        expect(captured.isError).toBe(false);
        expect(captured.structuredContent.saved).toBe(true);
        expect(captured.structuredContent.path).toMatch(/^raw\/inbox\/\d{4}-\d{2}-\d{2}-call-[0-9a-f]{6}\.md$/);
        expect(captured.structuredContent.approval_url).toMatch(new RegExp(`^${BASE}/approve/`));
        const pulls = (await store.forge.read()).pulls;
        expect(pulls).toHaveLength(1);
        expect(pulls[0]).toMatchObject({ state: 'open', title: 'Capture: Call' });
        // The capture's session is an ordinary session: the approval index lists it, the default branch is untouched.
        const index = await http(new URL('/approve/', url).toString(), { headers: { [HEADER]: assertion('a@example.com') } });
        expect(index.status).toBe(200);
        expect(index.body).toContain(captured.structuredContent.approval_url.split('/approve/')[1]!);
        const author = await store.git(['log', '-1', '--format=%ae', pulls[0]!.head], store.root);
        expect(author).toBe('a@example.com');
        expect(await store.git(['ls-remote', 'origin', 'refs/heads/main'])).toContain(await store.git(['rev-parse', 'origin/main']));

        const reader = await signIn(url, 'b@example.com');
        const refused = (await rpc(url, reader, 'tools/call', { name: 'capture', arguments: { title: 'x', body: 'y', source_type: 'email' } })).json.result as {
          isError: boolean;
          structuredContent: { error: { code: string } };
        };
        expect(refused).toMatchObject({ isError: true, structuredContent: { error: { code: 'mcp.insufficient_scope' } } });
        const noEdit = (await rpc(url, token, 'tools/call', { name: 'Edit', arguments: { file_path: 'projects/kestrel.md', old_string: 'March', new_string: 'April' } })).json.result as {
          isError: boolean;
          structuredContent: { error: { code: string } };
        };
        expect(noEdit).toMatchObject({ isError: true, structuredContent: { error: { code: 'mcp.insufficient_scope' } } });

        const foreign = await http(new URL('/mcp', url).toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'https://evil.example' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        });
        expect(foreign.status).toBe(403);

        expect((await store.git(['status', '--porcelain'])).trim()).toBe('');
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(stderr()).toContain('mcp a@example.com: tools/list');
        expect(stderr()).toContain('mcp a@example.com: tools/call find');
        expect(stderr()).toContain('per-process key');

        // A configuration change shows on the next initialize, with no restart.
        const configPath = path.join(store.root, 'contexture.yaml');
        const document = parseDocument(await readFile(configPath, 'utf8'));
        document.setIn(['organize', 'log_path'], 'records/log.md');
        await writeFile(`${configPath}.next`, document.toString());
        await rename(`${configPath}.next`, configPath);
        const next = (await rpc(url, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })).json.result as { instructions: string };
        expect(next.instructions).toContain('- `<log path>`: `records/log.md`');
        expect(next.instructions).not.toContain('- `<log path>`: `log.md`');
      });
    } finally {
      await store.tmp.cleanup();
    }
  });

  it('is absent without the block, and follows the block being added and removed with no restart', async () => {
    const store = await approvalStore(false);
    try {
      await withServer(store, async (url) => {
        const metaUrl = new URL('/.well-known/oauth-authorization-server', url).toString();
        expect((await http(metaUrl)).status).toBe(404);
        expect((await http(new URL('/mcp', url).toString(), { method: 'POST', body: '{}' })).status).toBe(405);

        const configPath = path.join(store.root, 'contexture.yaml');
        const without = await readFile(configPath, 'utf8');
        await writeFile(`${configPath}.next`, `${without}${MCP_BLOCK}`);
        await import('node:fs/promises').then((fs) => fs.rename(`${configPath}.next`, configPath));
        expect((await http(metaUrl)).status).toBe(200);
        expect((await http(new URL('/notes/', url).toString())).status).not.toBe(500);

        await writeFile(`${configPath}.next`, without);
        await import('node:fs/promises').then((fs) => fs.rename(`${configPath}.next`, configPath));
        expect((await http(metaUrl)).status).toBe(404);
        // publish-one-contexture-plugin D4: the connect page and its download go with the block, even for a verified member.
        expect((await http(new URL('/plugin/', url).toString(), { headers: { [HEADER]: assertion('a@example.com') } })).status).toBe(404);
        expect((await http(new URL('/plugin/contexture-store-chatgpt.zip', url).toString(), { headers: { [HEADER]: assertion('a@example.com') } })).status).toBe(404);
      });
    } finally {
      await store.tmp.cleanup();
    }
  });

  /**
   * offer-the-second-opinion-on-its-own D1, D4 (remote-access spec, *A store
   * may list who runs a second opinion* and *The server instructions give
   * this store's values*).
   */
  it('gives a person listed for the second opinion alone the four tools and nothing of the store', async () => {
    const store = await approvalStore(false);
    try {
      const config = await readFile(path.join(store.root, 'contexture.yaml'), 'utf8');
      await writeFile(path.join(store.root, 'contexture.yaml'), `${config}mcp:\n  readers: ["@example.com"]\n  second_opinion: ["o@elsewhere.example"]\n`);
      await store.git(['commit', '-qam', 'declare mcp', '--no-verify']);
      await store.git(['push', '-q', '--no-verify', 'origin', 'main']);
      await withServer(store, async (url) => {
        const token = await signIn(url, 'o@elsewhere.example');
        const names = async (t: string) => ((await rpc(url, t, 'tools/list')).json.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
        expect(await names(token)).toEqual(['second_opinion_preflight', 'second_opinion_critique', 'second_opinion_poll', 'second_opinion_result']);

        const init = await rpc(url, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
        const instructions = (init.json.result as { instructions: string }).instructions;
        for (const name of await names(token)) expect(instructions).toContain(`\`${name}\``);
        expect(instructions).toContain(`This server runs ctxr ${CLI_VERSION}.`);
        expect(instructions).not.toContain('## This store');
        expect(instructions).not.toContain('raw/inbox/');
        expect(instructions).not.toContain('log.md');

        const refused = async (t: string, name: string, args: Record<string, unknown>) => {
          const result = (await rpc(url, t, 'tools/call', { name, arguments: args })).json.result as { isError?: boolean; content: { text: string }[] };
          expect(result.isError, name).toBe(true);
          expect(result.content[0]!.text, name).toContain('mcp.insufficient_scope');
        };
        await refused(token, 'Read', { file_path: 'AGENTS.md' });
        await refused(token, 'find', { text: 'kestrel' });
        await refused(token, 'ctxr', { args: ['lint'] });

        // A reader the list leaves out keeps reading and loses the review.
        const reader = await signIn(url, 'a@example.com');
        expect(await names(reader)).not.toContain('second_opinion_critique');
        expect(await names(reader)).toContain('find');
        await refused(reader, 'second_opinion_preflight', {});
      });
    } finally {
      await store.tmp.cleanup();
    }
  });

  it('refuses sign-in without a verified assertion, and for a verified non-member', async () => {
    const store = await approvalStore(true);
    try {
      await withServer(store, async (url) => {
        const registration = await http(new URL('/register', url).toString(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
        const clientId = (JSON.parse(registration.body) as { client_id: string }).client_id;
        const params = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' });
        const authorize = new URL(`/authorize?${params.toString()}`, url).toString();
        expect((await http(authorize)).status).toBe(401);
        expect((await http(authorize, { headers: { [HEADER]: assertion('z@elsewhere.example') } })).status).toBe(403);
      });
    } finally {
      await store.tmp.cleanup();
    }
  });

  /**
   * publish-one-contexture-plugin D4 (remote-access spec, *The server's connect
   * page tells a member how to add the plugin and this store's connector*, and
   * *The connect page admits only the store's members*).
   */
  it("serves the connect page and the store's ChatGPT archive to a verified member, and no Claude archive", async () => {
    const store = await approvalStore(true);
    try {
      await withServer(store, async (url) => {
        const page = new URL('/plugin/', url).toString();
        expect((await http(page)).status).toBe(401);
        expect((await http(new URL('/plugin/contexture-store-chatgpt.zip', url).toString())).status).toBe(401);
        expect((await http(page, { headers: { [HEADER]: assertion('z@elsewhere.example') } })).status).toBe(403);
        expect((await http(new URL('/plugin/contexture-store-chatgpt.zip', url).toString(), { headers: { [HEADER]: assertion('z@elsewhere.example') } })).status).toBe(403);

        const member = { [HEADER]: assertion('b@example.com') };
        const html = await http(page, { headers: member });
        expect(html.status).toBe(200);
        expect(html.headers['content-type']).toBe('text/html; charset=utf-8');
        // Claude: contexture's marketplace and plugin, with automatic updates, replacing an uploaded store plugin.
        expect(html.body).toContain('<code>ayxuerui/contexture</code>');
        expect(html.body).toContain('Sync automatically');
        expect(html.body).toContain('Install the <strong>contexture</strong> plugin');
        expect(html.body).toContain('<code>contexture-store</code>, remove it');
        // This store's connector, and how to add it in each app.
        expect(html.body).toContain(`<code>${BASE}/mcp</code>`);
        expect(html.body).toContain('Add custom connector');
        expect(html.body).toContain('developer mode');
        // ChatGPT: the marketplace's two routes first, the archive last, and one copy only (offer-the-plugins-in-chatgpt D4).
        expect(html.body).toContain('<strong>Import marketplace</strong>, and enter <code>https://github.com/ayxuerui/contexture</code>');
        expect(html.body).toContain('<code>codex plugin marketplace add ayxuerui/contexture</code>');
        expect(html.body).toContain('<code>codex plugin add contexture@contexture</code>');
        expect(html.body).toContain('add the connector above as well');
        expect(html.body).toContain('Add custom MCP server');
        expect(html.body).toContain('For someone who can use neither route above');
        expect(html.body).toMatch(/If you uploaded a ChatGPT plugin for this (store|server)[^]*remove it after you install from the marketplace/);
        expect(html.body.indexOf('-chatgpt.zip"')).toBeGreaterThan(html.body.indexOf('codex plugin add'));
        // The store's ChatGPT archive, and no Claude archive.
        expect(html.body).toContain('href="/plugin/contexture-store-chatgpt.zip"');
        expect(html.body).not.toContain('claude.zip');
        expect(html.body).not.toContain('Upload plugin');
        expect((await http(new URL('/plugin', url).toString(), { headers: member })).status).toBe(200);
        expect((await http(new URL('/plugin/contexture-store-claude.zip', url).toString(), { headers: member })).status).toBe(404);
        expect((await http(new URL('/plugin/contexture-store-other.zip', url).toString(), { headers: member })).status).toBe(404);

        const exec = promisify(execFile);
        for (const [target, entry, server] of [['chatgpt', 'mcp.json', { type: 'streamable-http', url: `${BASE}/mcp` }]] as const) {
          const zip = await download(new URL(`/plugin/contexture-store-${target}.zip`, url).toString(), member);
          expect(zip.status).toBe(200);
          expect(zip.headers['content-type']).toBe('application/zip');
          expect(zip.headers['content-disposition']).toBe(`attachment; filename="contexture-store-${target}.zip"`);
          const file = path.join(store.tmp.root, `downloaded-${target}.zip`);
          await writeFile(file, zip.body);
          const listed = (await exec('unzip', ['-Z1', file])).stdout.split('\n');
          expect(listed).toContain('skills/ctxr-capture/SKILL.md');
          expect(listed).not.toContain('skills/ctxr-land/SKILL.md');
          const mcp = JSON.parse((await exec('unzip', ['-p', file, entry])).stdout) as { mcpServers: Record<string, Record<string, unknown>> };
          expect(mcp.mcpServers['contexture-store']).toMatchObject(server);
          // The store-independent skills, the same text the general Claude plugin carries.
          expect((await exec('unzip', ['-p', file, 'skills/ctxr-submit/SKILL.md'])).stdout).toBe(renderMcpSkills().find((s) => s.file === 'ctxr-submit')!.content);

          // The same bytes a second time: one build per served commit and configuration.
          const again = await download(new URL(`/plugin/contexture-store-${target}.zip`, url).toString(), member);
          expect(again.body.equals(zip.body)).toBe(true);
        }
      });
    } finally {
      await store.tmp.cleanup();
    }
  });

  /** offer-the-second-opinion-on-its-own D4 (remote-access spec, scenario *A second-opinion member is shown the small plugin*). */
  it('shows a second-opinion member the small plugin, and an archive that carries that skill alone', async () => {
    const store = await approvalStore(false);
    try {
      const config = await readFile(path.join(store.root, 'contexture.yaml'), 'utf8');
      await writeFile(path.join(store.root, 'contexture.yaml'), `${config}mcp:\n  readers: ["@example.com"]\n  second_opinion: ["o@elsewhere.example"]\n`);
      await store.git(['commit', '-qam', 'declare mcp', '--no-verify']);
      await store.git(['push', '-q', '--no-verify', 'origin', 'main']);
      await withServer(store, async (url) => {
        const member = { [HEADER]: assertion('o@elsewhere.example') };
        const html = await http(new URL('/plugin/', url).toString(), { headers: member });
        expect(html.status).toBe(200);
        expect(html.body).toContain('Install the <strong>contexture-second-opinion</strong> plugin');
        expect(html.body).toContain('<code>ayxuerui/contexture</code>');
        expect(html.body).toContain(`<code>${BASE}/mcp</code>`);
        expect(html.body).toContain('href="/plugin/contexture-second-opinion-store-chatgpt.zip"');
        expect(html.body).not.toContain('contexture-store-chatgpt.zip');
        // ChatGPT: the marketplace's two routes first, the archive last, and one copy only (offer-the-plugins-in-chatgpt D4).
        expect(html.body).toContain('<strong>Import marketplace</strong>, and enter <code>https://github.com/ayxuerui/contexture</code>');
        expect(html.body).toContain('<code>codex plugin marketplace add ayxuerui/contexture</code>');
        expect(html.body).toContain('<code>codex plugin add contexture-second-opinion@contexture</code>');
        expect(html.body).toContain('add the connector above as well');
        expect(html.body).toContain('Add custom MCP server');
        expect(html.body).toContain('For someone who can use neither route above');
        expect(html.body).toMatch(/If you uploaded a ChatGPT plugin for this (store|server)[^]*remove it after you install from the marketplace/);
        expect(html.body.indexOf('-chatgpt.zip"')).toBeGreaterThan(html.body.indexOf('codex plugin add'));
        expect(html.body).not.toContain('plugin add contexture@');
        expect(html.body).not.toContain('Install the <strong>contexture</strong> plugin');
        expect(html.body).not.toContain('install the <strong>contexture</strong> plugin');
        // The store's own archive carries every skill for a store: not this member's to fetch.
        expect((await http(new URL('/plugin/contexture-store-chatgpt.zip', url).toString(), { headers: member })).status).toBe(404);

        const zip = await download(new URL('/plugin/contexture-second-opinion-store-chatgpt.zip', url).toString(), member);
        expect(zip.status).toBe(200);
        const file = path.join(store.tmp.root, 'second-opinion.zip');
        await writeFile(file, zip.body);
        const exec = promisify(execFile);
        const listed = (await exec('unzip', ['-Z1', file])).stdout.trim().split('\n').sort();
        expect(listed).toEqual(['README.md', 'mcp.json', 'plugin.json', 'skills/ctxr-second-opinion/SKILL.md']);
        const mcp = JSON.parse((await exec('unzip', ['-p', file, 'mcp.json'])).stdout) as { mcpServers: Record<string, Record<string, unknown>> };
        expect(mcp.mcpServers['contexture-second-opinion-store']).toMatchObject({ type: 'streamable-http', url: `${BASE}/mcp` });

        // A reader is still shown contexture's plugin and the store's archive.
        const reader = await http(new URL('/plugin/', url).toString(), { headers: { [HEADER]: assertion('a@example.com') } });
        expect(reader.body).toContain('Install the <strong>contexture</strong> plugin');
        expect(reader.body).toContain('href="/plugin/contexture-store-chatgpt.zip"');
      });
    } finally {
      await store.tmp.cleanup();
    }
  });
});
