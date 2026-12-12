import { percentageBucket } from '../src/utils/percentageBucket';

test.each([
    ['skip-rules-v1', 'user-0', 86],
    ['skip-rules-v1', 'user-123', 2],
    ['other', 'user-0', 99],
] as const)('keeps stable percentage assignments for %s and %s', (namespace, id, expected) => {
    expect(percentageBucket(namespace, id)).toBe(expected);
});
