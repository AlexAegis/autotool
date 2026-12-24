import { coerce, compareBuild, minVersion, parse, validRange, type SemVer } from 'semver';

const parseComparableVersion = (version: string | undefined): SemVer | undefined => {
	if (!version) {
		return undefined;
	}

	const parsed = parse(version);
	if (parsed) {
		return parsed;
	}

	if (validRange(version)) {
		const rangeMin = minVersion(version);
		if (rangeMin) {
			return rangeMin;
		}
	}

	return version.includes(':')
		? undefined
		: (coerce(version, { includePrerelease: true }) ?? undefined);
};

const getVersionTier = (version: string | undefined, parsedVersion: SemVer | undefined): number => {
	if (!version || version.trim() === '') {
		return 0;
	}

	return parsedVersion ? 1 : 2;
};

export const sortVersions = (versions: (string | undefined)[]): string[] => {
	return versions
		.map((version) => {
			const parsedVersion = parseComparableVersion(version);
			return {
				version,
				parsedVersion,
				tier: getVersionTier(version, parsedVersion),
			};
		})
		.toSorted((a, b) => {
			if (a.tier !== b.tier) {
				return a.tier - b.tier;
			}

			return a.parsedVersion && b.parsedVersion
				? compareBuild(a.parsedVersion, b.parsedVersion)
				: 0;
		})
		.map((v) => v.version ?? '*');
};
