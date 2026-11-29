import type { Options } from 'globby';
import { vi } from 'vitest';

const globbyImpl = (patterns: string[] | string, _options?: Options): string[] => {
	if (typeof patterns === 'string') {
		return patterns.includes('*')
			? [patterns.replace('*', '.js'), patterns.replace('*', '.ts')]
			: [patterns];
	} else {
		return patterns.flatMap((pattern) => globbyImpl(pattern, _options));
	}
};

export const globby = vi.fn(globbyImpl);
