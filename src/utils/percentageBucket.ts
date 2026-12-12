/** Stable 0?99 bucket. Use a distinct namespace for each independent rollout. */
export function percentageBucket(namespace: string, id: string): number {
    let hash = 2166136261;
    for (const char of `${namespace}:${id}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return (hash >>> 0) % 100;
}
