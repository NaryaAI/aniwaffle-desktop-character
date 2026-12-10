// npm test. The update controller (src/main/updater.ts) against a fake electron-updater.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, describe, mock, test } from 'node:test';
import { canInstallNow, createUpdater, shouldInstallNow, type UpdaterOptions, type UpdateStatus } from '../src/main/updater.ts';

// The fakes are loosely typed (any): they stand in for the parts of electron-updater's API the controller uses.
type AnyFn = (...args: any[]) => any;
type Fake = AnyFn & { calls: unknown[][]; impl: AnyFn; once: AnyFn[] };
type Token = ReturnType<typeof cancellationToken>;

function deferred<T = unknown>() {
  let resolve!: (value: T) => void, reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Stand-in for vi.fn: records calls, runs queued one-shot implementations first, then the default one.
function fn(impl: AnyFn = () => undefined): Fake {
  const f = ((...args: unknown[]) => { f.calls.push(args); return (f.once.length ? f.once.shift()! : f.impl)(...args); }) as Fake;
  return Object.assign(f, { calls: [], impl, once: [] });
}

function cancellationToken() {
  let cancelled = false;
  const callbacks: (() => void)[] = [];
  return {
    get cancelled() { return cancelled; },
    cancel: fn(() => { cancelled = true; callbacks.forEach(callback => callback()); }),
    onCancel(callback: () => void) { if (cancelled) callback(); else callbacks.push(callback); },
  };
}

function result(available = false, version = '1.2.0'): { isUpdateAvailable: boolean; updateInfo: object; versionInfo: object; cancellationToken?: Token } {
  const updateInfo = { version, files: [], releaseDate: '2026-10-05T00:00:00Z' };
  return { isUpdateAvailable: available, updateInfo, versionInfo: updateInfo, ...(available ? { cancellationToken: cancellationToken() } : {}) };
}

function fakeAutoUpdater() {
  return Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true, allowDowngrade: true, allowPrerelease: true,
    setFeedURL: fn(),
    checkForUpdates: fn(async () => result()),
    downloadUpdate: fn(async () => ['/verified/update.zip']),
    quitAndInstall: fn(),
  });
}

const services: ReturnType<typeof createUpdater>[] = [];
function setup(overrides: Partial<UpdaterOptions> = {}) {
  const autoUpdater = fakeAutoUpdater(), statuses: UpdateStatus[] = [], logs: string[] = [];
  const updater = createUpdater({
    autoUpdater: autoUpdater as unknown as UpdaterOptions['autoUpdater'], enabled: true, isLive: () => false,
    onStatus: status => statuses.push(status), onLog: message => logs.push(message),
    ...overrides,
  });
  services.push(updater);
  return { autoUpdater, updater, statuses, logs };
}

async function flush() { for (let index = 0; index < 15; index++) await Promise.resolve(); }
// vi.useFakeTimers / advanceTimersByTimeAsync: fake time moves a millisecond at a time, promises settle in between.
const useFakeTimers = () => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
async function advance(ms: number) { for (let step = 0; step < ms; step++) { mock.timers.tick(1); await flush(); } }
const like = (actual: object, expected: object) => {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual((actual as Record<string, unknown>)[key], value, key);
};
async function makeReady(context: ReturnType<typeof setup>) {

  context.autoUpdater.checkForUpdates.impl = async () => result(true);
  await context.updater.check();
  await flush();
  assert.equal(context.updater.status.state, 'ready');
}

afterEach(() => { services.splice(0).forEach(service => service.stop()); mock.timers.reset(); });

describe('installation policy', () => {
  test('requires a ready update, an explicit request, and no live conversation', () => {
    assert.equal(shouldInstallNow({ state: 'ready', live: false, requested: true }), true);
    assert.equal(shouldInstallNow({ state: 'ready', live: true, requested: true }), false);
    assert.equal(shouldInstallNow({ state: 'ready', live: false, requested: false }), false);
    assert.equal(shouldInstallNow({ state: 'downloading', live: false, requested: true }), false);
    assert.equal(canInstallNow('ready', false), true);
    assert.equal(canInstallNow('ready', true), false);
    assert.equal(canInstallNow('idle', false), false);
  });

  test('downloads automatically under controller ownership without installing by itself', async () => {
    const context = setup();
    const info = result(true);
    context.autoUpdater.checkForUpdates.impl = async () => { context.autoUpdater.emit('update-available', info.updateInfo); return info; };
    await context.updater.check();
    await flush();
    assert.equal(context.autoUpdater.autoDownload, false);
    assert.equal(context.autoUpdater.autoInstallOnAppQuit, false);
    assert.equal(context.autoUpdater.allowDowngrade, false);
    assert.equal(context.autoUpdater.allowPrerelease, false);
    assert.deepEqual(context.autoUpdater.downloadUpdate.calls, [[info.cancellationToken]]);
    assert.deepEqual(context.statuses.map(status => status.state), ['checking', 'available', 'downloading', 'ready']);
    assert.equal(context.autoUpdater.quitAndInstall.calls.length, 0);
  });

  test('installs on quit only when asked to (Lumi asks)', () => {
    assert.equal(setup({ autoInstallOnAppQuit: true }).autoUpdater.autoInstallOnAppQuit, true);
  });

  test('checks live state again at the install command and deduplicates requests', async () => {
    let live = true;
    const context = setup({ isLive: () => live });
    await makeReady(context);
    assert.equal(context.updater.status.canInstallNow, false);
    assert.equal(context.updater.installNow(), false);
    live = false;
    assert.equal(context.updater.status.canInstallNow, true);
    assert.equal(context.updater.installNow(), true);
    assert.equal(context.updater.installPending, true);
    assert.equal(context.updater.installNow(), false);
    assert.equal(context.updater.status.canInstallNow, false);
    assert.deepEqual(context.autoUpdater.quitAndInstall.calls, [[false, true]]);
  });

  test('retains the verified download after a synchronous install failure, and lets the user retry', async () => {
    const context = setup();
    await makeReady(context);
    context.autoUpdater.quitAndInstall.once.push(() => { throw new Error('installer could not launch'); });
    assert.equal(context.updater.installNow(), false);
    like(context.updater.status, { state: 'ready', version: '1.2.0', progress: 1, canInstallNow: true });
    assert.match(context.updater.status.detail ?? '', /Please try again/);
    assert.equal(context.updater.installNow(), true);
  });

  test('reports a provider installation failure emitted synchronously by quitAndInstall', async () => {
    const context = setup();
    await makeReady(context);
    context.autoUpdater.quitAndInstall.impl = () => { context.autoUpdater.emit('error', new Error('no installer available')); };
    assert.equal(context.updater.installNow(), false);
    assert.equal(context.updater.installPending, false);
    like(context.updater.status, { state: 'ready', canInstallNow: true });
  });

  test('retains readiness after an asynchronous installation error', async () => {
    const context = setup();
    await makeReady(context);
    context.updater.installNow();
    context.autoUpdater.emit('error', new Error('installer permissions'));
    assert.equal(context.updater.installPending, false);
    like(context.updater.status, { state: 'ready', version: '1.2.0', canInstallNow: true });
    assert.equal(context.updater.installNow(), true);
  });

  test('ignores unrelated or late provider events after a verified download', async () => {
    const context = setup();
    await makeReady(context);
    context.autoUpdater.emit('update-not-available', result().updateInfo);
    context.autoUpdater.emit('update-available', result(true, '9.0.0').updateInfo);
    context.autoUpdater.emit('download-progress', { percent: 0 });
    context.autoUpdater.emit('error', new Error('unrelated network request'));
    like(await context.updater.check('interactive'), { state: 'ready', version: '1.2.0', detail: null });
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
  });
});

describe('checks and retry ownership', () => {
  test('is inert in unpackaged builds', async () => {
    const context = setup({ enabled: false });
    context.updater.start();
    assert.equal((await context.updater.check()).state, 'unsupported');
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 0);
    assert.equal(context.autoUpdater.eventNames().length, 0);
  });

  test('joins duplicate checks and an interactive join requests friendly failure copy', async () => {
    const context = setup();
    const check = deferred();
    context.autoUpdater.checkForUpdates.impl = () => check.promise;
    const first = context.updater.check();
    const second = context.updater.check('interactive');
    assert.equal(second, first);
    await flush();
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
    check.reject(new Error('net::ERR_NAME_NOT_RESOLVED'));
    like(await second, { state: 'error', detail: 'Couldn’t check for updates. Try again later.' });
    assert.match(context.logs.join('\n'), /ERR_NAME_NOT_RESOLVED/);
    assert.doesNotMatch(context.updater.status.detail ?? '', /ERR_NAME_NOT_RESOLVED/);
  });

  test('keeps background metadata failures quiet', async () => {
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => { throw new Error('offline'); };
    like(await context.updater.check(), { state: 'idle', detail: null });
  });

  test('retains the previous successful check state after a background failure', async () => {
    const context = setup();
    await context.updater.check();
    context.autoUpdater.checkForUpdates.impl = async () => { throw new Error('offline'); };
    like(await context.updater.check(), { state: 'current', detail: null });
  });

  test('retries a background failure even when presentation retains the previous current state', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10_000, retryDelaysMs: [20] });
    context.updater.start();
    await context.updater.check();
    context.autoUpdater.checkForUpdates.once.push(async () => { throw new Error('offline'); });
    assert.equal((await context.updater.check()).state, 'current');
    await advance(20);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 3);
    assert.equal(context.updater.status.state, 'current');
  });

  test('retries a timed-out current check after its transport settles', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10_000, retryDelaysMs: [20], checkTimeoutMs: 10 });
    context.updater.start();
    await context.updater.check();
    const raw = deferred();
    context.autoUpdater.checkForUpdates.once.push(() => raw.promise);
    const pending = context.updater.check();
    await advance(10);
    assert.equal((await pending).state, 'current');
    context.autoUpdater.emit('update-not-available', result().updateInfo);
    raw.reject(new Error('physical transport timed out'));
    await flush();
    await advance(20);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 3);
  });

  test('treats a missing embedded feed as unsupported and does not repeatedly retry it', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10, retryDelaysMs: [20], checkIntervalMs: 50 });
    context.autoUpdater.checkForUpdates.impl = async () => { throw new Error('ENOENT resources/app-update.yml'); };
    context.updater.start();
    await advance(100);
    like(context.updater.status, { state: 'unsupported', detail: 'Automatic updates aren’t available in this copy.' });
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
  });

  test('does not claim a null/disabled provider result is a successful check', async () => {
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => null;
    assert.equal((await context.updater.check()).state, 'unsupported');
  });

  test('starts once after the startup delay, then checks periodically', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10, checkIntervalMs: 100 });
    context.updater.start(); context.updater.start();
    await advance(9);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 0);
    await advance(1);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
    await advance(90);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 2);
  });

  test('bounds automatic retries and lets a manual check reset the budget', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 0, checkIntervalMs: 10_000, retryDelaysMs: [10, 20] });
    context.autoUpdater.checkForUpdates.impl = async () => { throw new Error('offline'); };
    context.updater.start();
    await advance(31);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 3);
    await advance(100);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 3);
    await context.updater.check('interactive');
    await advance(30);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 6);
  });

  test('releases a hung check, retains the provider flight, and ignores late events and results', async () => {
    useFakeTimers();
    const context = setup({ checkTimeoutMs: 50, startupDelayMs: 10_000, retryDelaysMs: [20] });
    const raw = deferred();
    context.autoUpdater.checkForUpdates.once.push(() => raw.promise);
    context.updater.start();
    const pending = context.updater.check('interactive');
    await advance(50);
    like(await pending, { state: 'error', detail: 'Couldn’t check for updates. Try again later.' });
    context.autoUpdater.emit('update-available', result(true).updateInfo);
    context.autoUpdater.emit('update-not-available', result().updateInfo);
    assert.equal((await context.updater.check('interactive')).state, 'error');
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
    const late = result(true);
    raw.resolve(late);
    await flush();
    assert.equal(late.cancellationToken!.cancelled, true);
    assert.equal(context.autoUpdater.downloadUpdate.calls.length, 0);
    assert.equal(context.updater.status.state, 'error');
    await advance(20);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 2);
    assert.equal(context.updater.status.state, 'current');
  });

  test('does not overlap a stuck provider while waiting for the physical timeout', async () => {
    useFakeTimers();
    const context = setup({ checkTimeoutMs: 10 });
    context.autoUpdater.checkForUpdates.impl = () => new Promise(() => undefined);
    const pending = context.updater.check('interactive');
    await advance(10);
    await pending;
    await context.updater.check('interactive');
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
  });
});

describe('download recovery', () => {
  test('skips new metadata checks during the same transfer', async () => {
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => result(true);
    const download = deferred();
    context.autoUpdater.downloadUpdate.impl = () => download.promise;
    await context.updater.check();
    assert.equal((await context.updater.check('interactive')).state, 'downloading');
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 1);
    download.resolve(['/verified/update.zip']);
    await flush();
    assert.equal(context.updater.status.state, 'ready');
  });

  test('throttles progress updates, clamps invalid values, and delivers readiness immediately', async () => {
    useFakeTimers();
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => result(true);
    context.autoUpdater.downloadUpdate.impl = () => new Promise(() => undefined);
    await context.updater.check();
    context.autoUpdater.emit('download-progress', { percent: 42 });
    assert.equal(context.updater.status.progress, 0.42);
    context.autoUpdater.emit('download-progress', { percent: 52 });
    assert.equal(context.updater.status.progress, 0.42);
    await advance(500);
    context.autoUpdater.emit('download-progress', { percent: 500 });
    assert.equal(context.updater.status.progress, 1);
    await advance(500);
    context.autoUpdater.emit('download-progress', { percent: Number.NaN });
    assert.equal(context.updater.status.progress, null);
    context.autoUpdater.emit('update-downloaded', { version: '1.2.0' });
    like(context.updater.status, { state: 'ready', progress: 1 });
  });

  test('rejects an unverified empty download result', async () => {
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => result(true);
    context.autoUpdater.downloadUpdate.impl = async () => [];
    await context.updater.check();
    await flush();
    like(context.updater.status, { state: 'error', version: '1.2.0', detail: 'Couldn’t download the update. We’ll try again later.' });
  });

  test('retains the pending version and retries a failed download with a fresh check and token', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10_000, retryDelaysMs: [20] });
    const first = result(true), second = result(true);
    context.autoUpdater.checkForUpdates.once.push(async () => first, async () => second);
    context.autoUpdater.downloadUpdate.once.push(async () => { throw new Error('connection reset'); });
    context.updater.start();
    await context.updater.check();
    await flush();
    like(context.updater.status, { state: 'error', version: '1.2.0' });
    await advance(20);
    assert.equal(context.autoUpdater.downloadUpdate.calls.length, 2);
    assert.equal(context.autoUpdater.downloadUpdate.calls[0][0], first.cancellationToken);
    assert.equal(context.autoUpdater.downloadUpdate.calls[1][0], second.cancellationToken);
    assert.equal(context.updater.status.state, 'ready');
  });

  test('cancels a stalled transfer, resets the watchdog with progress, and ignores stale completion', async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10_000, retryDelaysMs: [20], downloadTimeoutMs: 50 });
    const first = result(true);
    context.autoUpdater.checkForUpdates.once.push(async () => first);
    context.autoUpdater.checkForUpdates.impl = async () => result(true);
    context.autoUpdater.downloadUpdate.once.push(token => new Promise((_resolve, reject) => {
      token.onCancel(() => reject(new Error('cancelled')));
    }));
    context.updater.start();
    await context.updater.check();
    await advance(40);
    context.autoUpdater.emit('download-progress', { percent: 10 });
    await advance(40);
    assert.equal(first.cancellationToken!.cancelled, false);
    await advance(10);
    assert.equal(first.cancellationToken!.cancelled, true);
    context.autoUpdater.emit('update-downloaded', { version: '1.2.0' });
    assert.equal(context.updater.status.state, 'error');
    await advance(20);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 2);
    assert.equal(context.updater.status.state, 'ready');
  });

  test('does not lose a verified completion when the provider rejects afterwards', async () => {
    const context = setup();
    context.autoUpdater.checkForUpdates.impl = async () => result(true);
    const download = deferred();
    context.autoUpdater.downloadUpdate.impl = () => download.promise;
    await context.updater.check();
    context.autoUpdater.emit('update-downloaded', { version: '1.2.0' });
    download.reject(new Error('late provider error'));
    await flush();
    like(context.updater.status, { state: 'ready', version: '1.2.0' });
  });
});

describe('disposal', () => {
  test("clears schedules and owned listeners without removing another owner's listener", async () => {
    useFakeTimers();
    const context = setup({ startupDelayMs: 10, checkIntervalMs: 20 });
    const unrelated = fn();
    context.autoUpdater.on('update-available', unrelated);
    context.updater.start();
    context.updater.stop(); context.updater.stop(); context.updater.start();
    await advance(100);
    assert.equal(context.autoUpdater.checkForUpdates.calls.length, 0);
    assert.equal(context.autoUpdater.listenerCount('update-available'), 1);
    context.autoUpdater.emit('update-available', result(true).updateInfo);
    assert.equal(unrelated.calls.length, 1);
    assert.equal(context.statuses.length, 0);
  });

  test('settles waiting callers on shutdown and ignores late provider completion', async () => {
    const context = setup();
    const raw = deferred();
    context.autoUpdater.checkForUpdates.impl = () => raw.promise;
    const pending = context.updater.check('interactive');
    await flush();
    context.updater.stop();
    assert.equal((await pending).canInstallNow, false);
    const count = context.statuses.length;
    raw.resolve(result(true));
    await flush();
    assert.equal(context.statuses.length, count);
    assert.equal(context.autoUpdater.downloadUpdate.calls.length, 0);
    assert.equal(context.updater.installNow(), false);
  });

  test('cancels an active download and publishes no more state after shutdown', async () => {
    const context = setup();
    const info = result(true);
    context.autoUpdater.checkForUpdates.impl = async () => info;
    context.autoUpdater.downloadUpdate.impl = token => new Promise((_resolve, reject) => {
      token.onCancel(() => reject(new Error('cancelled')));
    });
    await context.updater.check();
    context.updater.stop();
    assert.equal(info.cancellationToken!.cancelled, true);
    const count = context.statuses.length;
    await flush();
    assert.equal(context.statuses.length, count);
  });
});
