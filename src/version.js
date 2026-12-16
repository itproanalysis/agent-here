import metadata from '../package.json' with { type: 'json' };
export const releaseVersion = metadata.version;
export const releaseSeries = releaseVersion.split('.').slice(0, 2).join('.');
