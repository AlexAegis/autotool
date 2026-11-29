import { coerce, compareBuild, minVersion, parse, validRange, type SemVer } from 'semver';

const parseComparableVersion = (version: string | undefined): SemVer | null => {
	if (!version) {
		return null;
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

	if (version.includes(':')) {
		return null;
	}

	return coerce(version, { includePrerelease: true });
};

const getVersionTier = (version: string | undefined, parsedVersion: SemVer | null): number => {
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
		.sort((a, b) => {
			if (a.tier !== b.tier) {
				return a.tier - b.tier;
			}

			if (a.parsedVersion && b.parsedVersion) {
				return compareBuild(a.parsedVersion, b.parsedVersion);
			}

			return 0;
		})
		.map((v) => v.version ?? '*');
};
