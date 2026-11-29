import { createMockLogger } from '@alexaegis/logging/mocks';
import type { AutotoolElement, AutotoolPluginObject } from 'autotool-plugin';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExecutorMap } from './create-executor-map.function.js';

describe('createExecutorMap', () => {
	const { mockLogger, logger } = createMockLogger(vi);

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('registers executors from plugins and preserves the first definition on collision', () => {
		const firstExecute = vi.fn();
		const secondExecute = vi.fn();

		const pluginA: AutotoolPluginObject<AutotoolElement> = {
			name: 'plugin-a',
			executors: {
				alpha: { type: 'alpha', execute: firstExecute },
			},
		};
		const pluginB: AutotoolPluginObject<AutotoolElement> = {
			name: 'plugin-b',
			executors: {
				alpha: { type: 'alpha', execute: secondExecute },
				mismatchedKey: { type: 'beta', execute: secondExecute },
			},
		};

		const map = createExecutorMap([pluginA, pluginB], { logger });

		expect(map.get('alpha')?.execute).toBe(firstExecute);
		expect(map.get('alpha')?.sourcePlugin).toBe(pluginA);
		expect(map.get('beta')?.sourcePlugin).toBe(pluginB);
		expect(mockLogger.warn).toHaveBeenCalledTimes(2);
	});
});
