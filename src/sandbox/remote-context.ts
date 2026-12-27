import { AsyncLocalStorage } from 'node:async_hooks';
import type { SandboxInstance } from './types';

/**
 * Provide only the selected sandbox's command capability to this provider call.
 * Concurrent checks must never share a global current sandbox or SSH identity.
 */
export const remoteSandbox = new AsyncLocalStorage<Pick<SandboxInstance, 'exec'>>();
