import type { ExecFileSyncOptions } from 'node:child_process';
import { vi } from 'vitest';

type ExecFileSync = (command: string, args: string[], options: ExecFileSyncOptions) => void;

const withCheckedVariablesOnly = ({ env, ...options }: ExecFileSyncOptions) => ({
	...options,
	env: {
		AUTOTOOL_RECURSION_DEPTH: env?.['AUTOTOOL_RECURSION_DEPTH'],
		YARN_ENABLE_SCRIPTS: env?.['YARN_ENABLE_SCRIPTS'],
		INHERITED_VARIABLE: env?.['INHERITED_VARIABLE'],
	},
});

export const execFileSyncMock = vi.fn<ExecFileSync>();

export const execFileSync: ExecFileSync = (command, args, options) => {
	execFileSyncMock(command, args, withCheckedVariablesOnly(options));
};
