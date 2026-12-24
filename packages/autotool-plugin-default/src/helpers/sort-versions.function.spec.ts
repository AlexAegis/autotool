import { describe, expect, it } from 'vitest';
import { sortVersions } from './sort-versions.function.js';

describe('sortVersions', () => {
	it('should be able to find the largest version', () => {
		const a = '1.1.1';
		const b = '1.2.0';
		const c = '2.9.0';

		const result = sortVersions([c, b, a]);
		expect(result).toEqual([a, b, c]);
	});

	it('should be able to find the largest version with version ranges mixed in', () => {
		const a = '^1.1.1';
		const b = '~1.2.0';

		const result = sortVersions([b, a]);
		expect(result).toEqual([a, b]);
	});

	it('should prefer the invalid version if one is invalid', () => {
		const a = '^1.1.1';
		const b = 'workspace:^';

		const result = sortVersions([b, a]);
		expect(result).toEqual([a, b]);
	});

	it('should prefer the defined version over undefined', () => {
		const a = '^1.1.1';

		const result = sortVersions([undefined, a]);
		expect(result).toEqual(['*', a]);
	});

	it('should prefer the invalid version over undefined', () => {
		const b = 'workspace:^';

		const result = sortVersions([undefined, b]);
		expect(result).toEqual(['*', b]);
	});

	it('should return an empty array for an empty array', () => {
		const result = sortVersions([]);
		expect(result).toEqual([]);
	});

	it('should sort prereleases below stable releases regardless of input order', () => {
		expect(sortVersions(['1.2.3', '1.2.3-alpha.1'])).toEqual(['1.2.3-alpha.1', '1.2.3']);
		expect(sortVersions(['1.2.3-alpha.1', '1.2.3'])).toEqual(['1.2.3-alpha.1', '1.2.3']);
		expect(sortVersions(['^1.2.3', '^1.2.3-beta.1'])).toEqual(['^1.2.3-beta.1', '^1.2.3']);
	});

	it('should keep non-semver pairs and multiple undefined entries antisymmetric', () => {
		expect(sortVersions(['workspace:^', 'catalog:'])).toEqual(['workspace:^', 'catalog:']);
		expect(sortVersions(['catalog:', 'workspace:^'])).toEqual(['catalog:', 'workspace:^']);
		expect(sortVersions([undefined, undefined])).toEqual(['*', '*']);
	});

	it('should sort a version with a protocol above valid semver versions', () => {
		expect(sortVersions(['workspace:^1.0.0', '^2.0.0'])).toEqual([
			'^2.0.0',
			'workspace:^1.0.0',
		]);
	});

	it('should sort empty and whitespace-only strings below valid semver versions', () => {
		expect(sortVersions(['^1.0.0', ''])).toEqual(['', '^1.0.0']);
		expect(sortVersions(['^1.0.0', ' '.repeat(3)])).toEqual([' '.repeat(3), '^1.0.0']);
	});
});
