import { Capacitor, registerPlugin } from '@capacitor/core';

interface UploadKeepAlivePlugin {
  start(): Promise<{ running: boolean }>;
  stop(): Promise<{ running: boolean }>;
}

const Native = registerPlugin<UploadKeepAlivePlugin>('UploadKeepAlive');

let running = false;

/**
 * Keeps the Android app alive (foreground service + wake lock) while photos are uploading, so a blank screen does not
 * stop them. Idempotent, and a no-op on the web or when the native part is missing. Never throws.
 */
export async function setUploadKeepAlive(active: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  if (active === running) return;
  running = active;
  try {
    if (active) await Native.start();
    else await Native.stop();
  } catch {
    running = !active; // try again on the next pass
  }
}
