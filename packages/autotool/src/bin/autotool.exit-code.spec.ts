import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runAutotoolCliMock = vi.hoisted(() => vi.fn<() => Promise<number>>());

vi.mock('./run-autotool-cli.function.js', () => {
	return {
		runAutotoolCli: runAutotoolCliMock,
	};
});

const startAutotool = async () => {
	const run = Promise.withResolvers<number>();
	runAutotoolCliMock.mockReturnValueOnce(run.promise);
	await import('./autotool.js');
	return run;
};

describe('autotool (exit code of the process)', () => {
	const originalExitCode = process.exitCode;

	beforeEach(() => {
		vi.resetModules();
		process.exitCode = undefined;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		process.exitCode = originalExitCode;
	});

	it('exits with the code of a failed run', async () => {
		const run = await startAutotool();

		run.resolve(2);
		await run.promise;

		expect(process.exitCode).toBe(2);
	});

	it('leaves the exit code unset after a successful run', async () => {
		const run = await startAutotool();

		run.resolve(0);
		await run.promise;

		expect(process.exitCode).toBeUndefined();
	});

	it('prints the error of a rejected run and exits with 1', async () => {
		const consoleErrorMock = vi.spyOn(console, 'error').mockReturnValue();
		const error = new Error('rejected');
		const run = await startAutotool();

		run.reject(error);
		await expect(run.promise).rejects.toBe(error);

		expect(consoleErrorMock).toHaveBeenCalledWith(error);
		expect(process.exitCode).toBe(1);
	});
});
