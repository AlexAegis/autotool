import { createMockLogger } from '@alexaegis/logging/mocks';
import type { AutotoolElement, AutotoolPluginObject, ExecutorMap } from 'autotool-plugin';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkIfTheresAnElementWithoutValidExecutor } from './check-if-theres-an-element-without-valid-executor.function.js';

describe('checkIfTheresAnElementWithoutValidExecutor', () => {
	const { mockLogger, logger } = createMockLogger(vi);

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('returns false when every plugin element references a registered executor', () => {
		const plugin: AutotoolPluginObject<AutotoolElement> = {
			name: 'plugin-a',
			elements: [{ executor: 'known' }],
		};
		const executorMap: ExecutorMap = new Map([
			['known', { type: 'known', execute: vi.fn(), sourcePlugin: plugin }],
		]);

		const failed = checkIfTheresAnElementWithoutValidExecutor(
			{ plugins: [plugin], executorMap },
			{ logger },
		);

		expect(failed).toBe(false);
		expect(mockLogger.error).not.toHaveBeenCalled();
	});

	it('returns true and logs an error when an element references an unknown executor', () => {
		const plugin: AutotoolPluginObject<AutotoolElement> = {
			name: 'plugin-a',
			elements: [{ executor: 'missingExecutor' }],
		};
		const executorMap: ExecutorMap = new Map();

		const failed = checkIfTheresAnElementWithoutValidExecutor(
			{ plugins: [plugin], executorMap },
			{ logger },
		);

		expect(failed).toBe(true);
		expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('missingExecutor'));
	});
});
