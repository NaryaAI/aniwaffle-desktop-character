// App updates, owned by the main process. Installed builds check the public feed 10 s after start and every 6 hours,
// and download in the background. Lumi installs the update only when the app quits (autoInstallOnAppQuit); its tray has
// no update items, so the install-now path here goes unused. Nothing is installed while a conversation is live.
// electron-updater owns feed parsing, signature/checksum verification and its download cache. This controller owns
// scheduling, cancellation and UI state. Its automatic download is disabled only so every download has an owned
// cancellation token; the controller starts it immediately after a check.

import type { AppUpdater, UpdateCheckResult } from "electron-updater";

export type UpdateState =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "current"
  | "error"
  | "unsupported";

export interface UpdateStatus {
  state: UpdateState;
  /** Version waiting to be installed, when one is. */
  version: string | null;
  /** 0-1 while downloading. */
  progress: number | null;
  /** User-facing copy only. Provider errors belong in logs, never the UI. */
  detail: string | null;
  /** Restart-to-update is offered only when this is true. */
  canInstallNow: boolean;
}

export interface InstallDecisionInput {
  state: UpdateState;
  live: boolean;
  requested: boolean;
}

export function shouldInstallNow(input: InstallDecisionInput): boolean {
  return input.state === "ready" && !input.live && input.requested;
}

export function canInstallNow(state: UpdateState, live: boolean): boolean {
  return state === "ready" && !live;
}

type AutoUpdater = Pick<
  AppUpdater,
  | "autoDownload"
  | "autoInstallOnAppQuit"
  | "allowDowngrade"
  | "allowPrerelease"
  | "checkForUpdates"
  | "downloadUpdate"
  | "quitAndInstall"
  | "setFeedURL"
  | "on"
  | "removeListener"
>;

export interface UpdaterOptions {
  autoUpdater: AutoUpdater;
  /** Unpackaged builds have no trusted update artifacts. */
  enabled: boolean;
  feedUrl?: string | undefined;
  isLive: () => boolean;
  onStatus: (status: UpdateStatus) => void;
  onLog?: (message: string) => void;
  /** Install a downloaded update when the app quits. */
  autoInstallOnAppQuit?: boolean;
  checkIntervalMs?: number;
  checkTimeoutMs?: number;
  /** An idle transfer is cancelled; receiving progress resets this watchdog. */
  downloadTimeoutMs?: number;
  startupDelayMs?: number;
  retryDelaysMs?: readonly number[];
}

const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_CHECK_TIMEOUT_MS = 20 * 1000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 90 * 1000;
const DEFAULT_STARTUP_DELAY_MS = 10 * 1000;
const DEFAULT_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
const PROGRESS_INTERVAL_MS = 500;
const CHECK_FAILED_MESSAGE = "Couldn’t check for updates. Try again later.";
const DOWNLOAD_FAILED_MESSAGE = "Couldn’t download the update. We’ll try again later.";
const INSTALL_FAILED_MESSAGE = "Couldn’t restart to finish the update. Please try again.";
const UNAVAILABLE_MESSAGE = "Automatic updates aren’t available in this copy.";

type CheckMode = "background" | "interactive";
type CancellationToken = NonNullable<UpdateCheckResult["cancellationToken"]>;

interface CheckAttempt {
  previous: UpdateStatus;
  interactive: boolean;
  expired: boolean;
  failed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  finish: () => void;
}

interface DownloadAttempt {
  version: string;
  token: CancellationToken;
  expired: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

function technicalError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isUnconfigured(error: unknown): boolean {
  return /app-update\.yml/i.test(technicalError(error));
}

/**
 * electron-updater owns feed parsing, signature/checksum verification and its
 * download cache. This controller owns scheduling, cancellation and UI state.
 * Its automatic download is disabled only so every download has an owned
 * cancellation token; the controller starts it immediately after a check.
 */
export function createUpdater(options: UpdaterOptions) {
  const { autoUpdater } = options;
  const log = (message: string) => options.onLog?.(message);
  let status: UpdateStatus = {
    state: options.enabled ? "idle" : "unsupported",
    version: null,
    progress: null,
    detail: options.enabled ? null : "Updates apply to installed builds only.",
    canInstallNow: false,
  };
  let disposed = false;
  let started = false;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let needsRetry = false;
  let checkAttempt: CheckAttempt | null = null;
  let checkPromise: Promise<UpdateStatus> | null = null;
  let downloadAttempt: DownloadAttempt | null = null;
  let installRequested = false;
  let lastProgressPublishedAt = -Infinity;
  const listeners: Array<[string, (...args: any[]) => void]> = [];

  function snapshot(): UpdateStatus {
    return {
      ...status,
      canInstallNow: !disposed && !installRequested && canInstallNow(status.state, options.isLive()),
    };
  }

  function publish(patch: Partial<UpdateStatus>) {
    if (disposed) return;
    status = { ...status, ...patch };
    status.canInstallNow = snapshot().canInstallNow;
    options.onStatus(snapshot());
  }

  function clearRetry() {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  }

  function scheduleRetry() {
    if (!started || disposed || !needsRetry || status.state === "unsupported" || status.state === "ready") return;
    const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    if (retryTimer !== null || retryCount >= delays.length) return;
    const delay = delays[retryCount];
    retryTimer = setTimeout(() => {
      retryTimer = null;
      // A timed-out provider is kept owned until its transport really settles;
      // never label a joined, still-stuck request as a new successful check.
      if (checkAttempt !== null || downloadAttempt !== null) return;
      retryCount += 1;
      runCheck("background", true).catch((error) => log(`Update retry failed: ${technicalError(error)}`));
    }, delay);
    retryTimer.unref?.();
  }

  function checkFailed(attempt: CheckAttempt, error: unknown) {
    attempt.failed = true;
    needsRetry = !isUnconfigured(error);
    log(`Update check failed: ${technicalError(error)}`);
    if (isUnconfigured(error)) {
      publish({ state: "unsupported", version: null, progress: null, detail: UNAVAILABLE_MESSAGE });
    } else if (attempt.interactive) {
      publish({ state: "error", version: null, progress: null, detail: CHECK_FAILED_MESSAGE });
    } else {
      publish({
        state: attempt.previous.state === "current" ? "current" : "idle",
        version: null,
        progress: null,
        detail: null,
      });
    }
  }

  function armDownloadWatchdog(attempt: DownloadAttempt) {
    if (attempt.timer !== null) clearTimeout(attempt.timer);
    attempt.timer = setTimeout(() => {
      if (disposed || downloadAttempt !== attempt || status.state === "ready") return;
      attempt.expired = true;
      needsRetry = true;
      log("Update download stalled; cancelling its transfer");
      publish({ state: "error", progress: null, detail: DOWNLOAD_FAILED_MESSAGE });
      attempt.token.cancel();
    }, options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS);
    attempt.timer.unref?.();
  }

  function beginDownload(result: UpdateCheckResult) {
    const version = result.updateInfo?.version;
    const token = result.cancellationToken;
    if (typeof version !== "string" || version.length === 0 || token === undefined) {
      throw new Error("Update provider did not supply a version and cancellation token");
    }
    const attempt: DownloadAttempt = { version, token, expired: false, timer: null };
    downloadAttempt = attempt;
    lastProgressPublishedAt = -Infinity;
    publish({ state: "downloading", version, progress: 0, detail: null });
    armDownloadWatchdog(attempt);
    // The library settles this promise after its events and cache validation.
    // Keep the attempt until settlement, including after a cancellation.
    Promise.resolve()
      .then(() => autoUpdater.downloadUpdate(token))
      .then((files) => {
        if (disposed || attempt.expired || downloadAttempt !== attempt) return;
        if (status.state !== "ready") {
          if (files.length === 0) throw new Error("Update download returned no verified files");
          publish({ state: "ready", version, progress: 1, detail: null });
        }
        retryCount = 0;
        needsRetry = false;
        clearRetry();
      })
      .catch((error) => {
        if (disposed || downloadAttempt !== attempt) return;
        log(`Update download failed: ${technicalError(error)}`);
        if (status.state !== "ready" && !attempt.expired) {
          needsRetry = true;
          publish({ state: "error", progress: null, detail: DOWNLOAD_FAILED_MESSAGE });
        }
      })
      .then(() => {
        if (attempt.timer !== null) clearTimeout(attempt.timer);
        if (downloadAttempt === attempt) downloadAttempt = null;
        if (!disposed && status.state !== "ready") scheduleRetry();
      });
  }

  function on(event: string, listener: (...args: any[]) => void) {
    autoUpdater.on(event as any, listener);
    listeners.push([event, listener]);
  }

  if (options.enabled) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = options.autoInstallOnAppQuit ?? false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    try {
      if (options.feedUrl) autoUpdater.setFeedURL({ provider: "generic", url: options.feedUrl });
    } catch (error) {
      log(`Update feed configuration failed: ${technicalError(error)}`);
      publish({ state: "unsupported", detail: UNAVAILABLE_MESSAGE });
    }
    on("update-available", (info) => {
      if (checkAttempt === null || checkAttempt.expired || status.state === "ready") return;
      publish({ state: "available", version: info.version ?? null, progress: 0, detail: null });
    });
    on("update-not-available", () => {
      if (checkAttempt === null || checkAttempt.expired || status.state === "ready") return;
      publish({ state: "current", version: null, progress: null, detail: null });
    });
    on("download-progress", (progress) => {
      const attempt = downloadAttempt;
      if (attempt === null || attempt.expired || status.state === "ready") return;
      armDownloadWatchdog(attempt);
      const now = Date.now();
      if (now - lastProgressPublishedAt < PROGRESS_INTERVAL_MS) return;
      lastProgressPublishedAt = now;
      const percent = progress.percent;
      publish({
        state: "downloading",
        progress: Number.isFinite(percent) ? Math.max(0, Math.min(1, percent / 100)) : null,
      });
    });
    on("update-downloaded", (info) => {
      const attempt = downloadAttempt;
      if (attempt === null || attempt.expired || info.version !== attempt.version) return;
      log(`Update ${attempt.version} is verified and ready for an explicit restart`);
      if (attempt.timer !== null) clearTimeout(attempt.timer);
      publish({ state: "ready", version: attempt.version, progress: 1, detail: null });
    });
    on("error", (error) => {
      log(`Update provider error: ${technicalError(error)}`);
      // Check/download promises own their failure transition and retry. A
      // later installation error must preserve the verified downloaded update.
      if (status.state === "ready" && installRequested) {
        installRequested = false;
        publish({ detail: INSTALL_FAILED_MESSAGE });
      }
    });
  }

  function runCheck(mode: CheckMode, retry = false): Promise<UpdateStatus> {
    if (disposed || !options.enabled || status.state === "unsupported") return Promise.resolve(snapshot());
    if (checkPromise !== null) {
      if (mode === "interactive" && checkAttempt !== null) checkAttempt.interactive = true;
      return checkPromise;
    }
    if (checkAttempt !== null || downloadAttempt !== null || status.state === "ready") {
      return Promise.resolve(snapshot());
    }
    if (!retry) {
      retryCount = 0;
      clearRetry();
    }
    let resolveResult: (status: UpdateStatus) => void;
    const pending = new Promise<UpdateStatus>((resolve) => { resolveResult = resolve; });
    const attempt: CheckAttempt = {
      previous: snapshot(), interactive: mode === "interactive", expired: false, failed: false, timer: null,
      finish: () => {
        if (checkPromise !== pending) return;
        checkPromise = null;
        resolveResult(snapshot());
      },
    };
    checkAttempt = attempt;
    checkPromise = pending;
    publish({ state: "checking", version: null, progress: null, detail: null });
    attempt.timer = setTimeout(() => {
      if (disposed || checkAttempt !== attempt) return;
      attempt.expired = true;
      // The patched ElectronHttpExecutor owns the physical idle timeout and
      // abort. This shorter UI deadline must not start an overlapping flight.
      checkFailed(attempt, new Error("Update check timed out"));
      attempt.finish();
    }, options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS);
    attempt.timer.unref?.();
    Promise.resolve()
      .then(() => autoUpdater.checkForUpdates())
      .then((result) => {
        if (disposed || attempt.expired || checkAttempt !== attempt) {
          result?.cancellationToken?.cancel();
          return;
        }
        if (result === null) {
          publish({ state: "unsupported", detail: UNAVAILABLE_MESSAGE });
        } else if (result.isUpdateAvailable) {
          beginDownload(result);
        } else {
          publish({ state: "current", version: null, progress: null, detail: null });
          retryCount = 0;
          needsRetry = false;
          clearRetry();
        }
      })
      .catch((error) => {
        if (!disposed && !attempt.expired && checkAttempt === attempt) checkFailed(attempt, error);
      })
      .then(() => {
        if (attempt.timer !== null) clearTimeout(attempt.timer);
        if (checkAttempt === attempt) checkAttempt = null;
        attempt.finish();
        if (!disposed && attempt.failed) scheduleRetry();
      });
    return pending;
  }

  return {
    get status(): UpdateStatus { return snapshot(); },
    /** Native installation may stage asynchronously; true until it finishes or fails. */
    get installPending(): boolean { return installRequested; },
    check(mode: CheckMode = "background"): Promise<UpdateStatus> { return runCheck(mode); },
    start(): void {
      if (disposed || started || !options.enabled || status.state === "unsupported") return;
      started = true;
      startupTimer = setTimeout(() => {
        startupTimer = null;
        runCheck("background").catch((error) => log(`Update check failed: ${technicalError(error)}`));
      }, options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS);
      startupTimer.unref?.();
      intervalTimer = setInterval(() => {
        runCheck("background").catch((error) => log(`Update check failed: ${technicalError(error)}`));
      }, options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS);
      intervalTimer.unref?.();
    },
    /** Terminal disposal on app shutdown; remove only this owner's listeners. */
    stop(): void {
      if (disposed) return;
      disposed = true;
      if (startupTimer !== null) clearTimeout(startupTimer);
      if (intervalTimer !== null) clearInterval(intervalTimer);
      if (checkAttempt?.timer != null) clearTimeout(checkAttempt.timer);
      if (downloadAttempt?.timer != null) clearTimeout(downloadAttempt.timer);
      clearRetry();
      for (const [event, listener] of listeners) autoUpdater.removeListener(event as any, listener);
      listeners.length = 0;
      checkAttempt?.finish();
      downloadAttempt?.token.cancel();
      startupTimer = null;
      intervalTimer = null;
    },
    installNow(): boolean {
      if (disposed || installRequested || !shouldInstallNow({ state: status.state, live: options.isLive(), requested: true })) {
        return false;
      }
      installRequested = true;
      publish({ detail: null });
      try {
        autoUpdater.quitAndInstall(false, true);
        return installRequested;
      } catch (error) {
        installRequested = false;
        log(`Update installation failed: ${technicalError(error)}`);
        publish({ detail: INSTALL_FAILED_MESSAGE });
        return false;
      }
    },
  };
}

export type Updater = ReturnType<typeof createUpdater>;
