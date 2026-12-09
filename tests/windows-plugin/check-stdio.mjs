// Real launcher/STDIO startup with an in-process credential reader fixture.
// No Credential Manager writes, desktop installation, or SolarWinds API calls.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, parse, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../plugins/swsd/', import.meta.url));
const fixturePrefix = 'swsd-stdio-';
function isStdioFixture(candidate, temporaryRoot, allocatedName, parsePath = parse) {
  const { dir, base } = parsePath(candidate);
  return dir === temporaryRoot && base === allocatedName && base.startsWith(fixturePrefix);
}

const driveRoot = 'R:\\';
const testName = `${fixturePrefix}Ab1XY2`;
assert.ok(isStdioFixture(win32.join(driveRoot, testName), driveRoot, testName, win32.parse));
assert.ok(!isStdioFixture(win32.join('S:\\', testName), driveRoot, testName, win32.parse));
assert.ok(!isStdioFixture(win32.join(driveRoot, `${fixturePrefix}Other1`), driveRoot, testName, win32.parse));
assert.ok(!isStdioFixture(win32.join(driveRoot, 'nested', testName), driveRoot, testName, win32.parse));
assert.ok(!isStdioFixture(win32.join(driveRoot, 'foreign'), driveRoot, 'foreign', win32.parse));

const fakeToken = randomBytes(32).toString('hex');
const runtimeVersion = JSON.parse(await readFile(join(root, 'runtime/package.json'), 'utf8')).dependencies['swsd-mcp'];
const runtime = resolve(process.argv[2] ?? join(root, 'runtime/node_modules/swsd-mcp/dist'));
const { PROFILE_TOOLS } = await import(pathToFileURL(join(runtime, 'config/profiles.js')).href);
const quotePs = s => s.replaceAll("'", "''");
const ps = (file) => new Promise((resolvePromise, reject) => {
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', file], { windowsHide: true });
  let output = '';
  p.stdout.on('data', d => { output += d; });
  p.stderr.on('data', d => { output += d; });
  p.on('error', reject);
  p.on('exit', code => code === 0 ? resolvePromise(output) : reject(new Error(output)));
});
let server;
const stopServer = async () => {
  if (!server) return;
  await new Promise(resolveDone => {
    const killer = spawn('taskkill.exe', ['/PID', String(server.pid), '/T', '/F'], {stdio:'ignore', windowsHide: true});
    killer.on('exit', resolveDone); killer.on('error', resolveDone);
  });
  server = undefined;
};
// Resolve 8.3 short names (for example RUNNER~1 on GitHub runners); SWSD setup rejects redirected paths.
const temporaryRoot = await realpath(tmpdir());
const allocated = await mkdtemp(join(temporaryRoot, fixturePrefix));
let temporary = allocated;
try {
  temporary = await realpath(allocated);
  assert.match(runtimeVersion, /^\d+\.\d+\.\d+$/);
  const sourcePackage = dirname(runtime);
  const sourceParent = dirname(sourcePackage);
  const installedSource = basename(sourceParent) === 'node_modules';
  const installedModules = join(temporary, 'runtime', runtimeVersion, 'node_modules');
  const copyOptions = { recursive: true, dereference: true };
  // Keep the runtime's dependencies in the fixture and satisfy SWSD's reparse-point checks.
  await cp(installedSource ? sourceParent : join(sourcePackage, 'node_modules'), installedModules, copyOptions);
  if (!installedSource) {
    const installedPackage = join(installedModules, 'swsd-mcp');
    await mkdir(installedPackage, { recursive: true });
    await copyFile(join(sourcePackage, 'package.json'), join(installedPackage, 'package.json'));
    await cp(runtime, join(installedPackage, 'dist'), copyOptions);
  }
  await writeFile(join(temporary, 'runtime', 'active.txt'), `${runtimeVersion}\n`);

  const stripBom = (text) => text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const common = stripBom(await readFile(join(root, 'scripts/Common.ps1'), 'utf8'))
    .replace("$script:SwsdHome = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'swsd-mcp'", `$script:SwsdHome = '${quotePs(temporary)}'`);
  assert.ok(common.includes(`$script:SwsdHome = '${quotePs(temporary)}'`), 'Launcher fixture must isolate the setup home');
  const readerFixture = `Add-Type -TypeDefinition @'
namespace SwsdDesktop {
  public static class Credentials {
    public static string Read(string target) { return System.Environment.GetEnvironmentVariable("SWSD_TEST_TOKEN"); }
    public static void Save(string target, string secret) { throw new System.InvalidOperationException("Credential writes are forbidden in this test."); }
    public static void Remove(string target) { throw new System.InvalidOperationException("Credential deletes are forbidden in this test."); }
  }
}
'@\n`;
  await writeFile(join(temporary, 'Common.ps1'), readerFixture + common);
  await copyFile(join(root, 'scripts/Initialize-SwsdPowerShell.ps1'), join(temporary, 'Initialize-SwsdPowerShell.ps1'));
  await writeFile(join(temporary, 'Start-Swsd.ps1'), await readFile(join(root, 'scripts/Start-Swsd.ps1')));
  await mkdir(join(temporary, 'assets'));
  await copyFile(join(root, 'assets/tool-catalog.json'), join(temporary, 'assets/tool-catalog.json'));
  const upcoming = ['swsd_list_tasks', 'swsd_link_records_to_incident', 'swsd_delete_attachment'];
  const customTools = ['swsd_get_me', ...upcoming];
  const catalogCheck = join(temporary, 'catalog.ps1');
  await writeFile(catalogCheck,
    "$ErrorActionPreference='Stop'\n. (Join-Path $PSScriptRoot 'Common.ps1')\n@(Get-SwsdRuntimeCatalog).name | ConvertTo-Json\n");
  assert.deepEqual(JSON.parse(await ps(catalogCheck)).sort(), [...PROFILE_TOOLS.operations].sort());
  for (const profile of ['custom','triage','agent','knowledge','operations','full']) {
  // Save through the same function as the dropdown, then launch a separate server process.
  const saveProfile = profile === 'custom'
    ? `$saved = Save-SwsdCustomProfile -Value ([pscustomobject]@{name='Fixture';version=1;tools=@('${customTools.join("','")}')})\nSave-SwsdProfile -Profile custom -ProfileFile $saved.path\nGet-Content -LiteralPath $saved.path -Raw`
    : `Save-SwsdProfile -Profile '${profile}'`;
  await writeFile(join(temporary, 'profile.ps1'), `$ErrorActionPreference='Stop'\n. (Join-Path $PSScriptRoot 'Common.ps1')\n${saveProfile}`);
  const saved = await ps(join(temporary, 'profile.ps1'));
  const selected = customTools.filter(name => PROFILE_TOOLS.operations.includes(name));
  if (profile === 'custom') assert.deepEqual(JSON.parse(saved).tools, selected);
  server = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(temporary, 'Start-Swsd.ps1')],
    { windowsHide: true, env: { ...process.env, SWSD_TEST_TOKEN: fakeToken } });
  let text = '';
  let errors = '';
  const messages = new Map();
  const pending = new Map();
  server.stderr.on('data', d => { errors += d; });
  server.stdout.on('data', d => {
    text += d;
    let newline;
    while ((newline = text.indexOf('\n')) >= 0) {
      const line = text.slice(0, newline).trim(); text = text.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { throw new Error('Non-JSON data on MCP stdout'); }
      if ('id' in message) { messages.set(message.id, message); pending.get(message.id)?.(message); }
    }
  });
  const request = async (id, method, params) => {
    const result = new Promise((resolveRequest, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${method}; stderr length ${errors.length}`)), 30000);
      pending.set(id, m => { clearTimeout(timeout); resolveRequest(m); });
    });
    server.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    return result;
  };
  const initialized = await request(1, 'initialize', {protocolVersion:'2025-03-26', capabilities:{}, clientInfo:{name:'swsd-plugin-check',version:'1.0'}});
  assert.ok(initialized.result?.serverInfo);
  assert.equal(initialized.result.serverInfo.version, runtimeVersion);
  server.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const listing = await request(2, 'tools/list', {});
  if (profile !== 'custom') assert.ok(listing.result.tools.some(t => t.name === 'swsd_health_check'));
  assert.ok(listing.result.tools.some(t => t.name === 'swsd_get_me'));
  const canonical = profile === 'full' ? 'operations' : profile;
  const expected = profile === 'custom' ? selected : PROFILE_TOOLS[canonical];
  assert.deepEqual(listing.result.tools.map(t => t.name).sort(), [...expected].sort());
  await request(3, 'tools/list', {});
  assert.equal((errors.match(/SWSD_PROFILE=full is deprecated/g) ?? []).length, profile === 'full' ? 1 : 0);
  assert.ok(!JSON.stringify([...messages.values()]).includes(fakeToken));
  assert.ok(!errors.includes(fakeToken));
  console.log(`PASS: saved ${profile} profile starts with exactly ${listing.result.tools.length} expected tools; no credential in protocol output.`);
  await stopServer();
  }
} finally {
  await stopServer();
  assert.ok(isStdioFixture(temporary, temporaryRoot, basename(allocated)), 'Cleanup must target the allocated STDIO fixture');
  await rm(temporary, {recursive:true,force:true});
}
