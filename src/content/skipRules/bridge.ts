import type { RuleEvent } from './types';

export interface RuleRuntime {
    observe(): void;
    action(event: RuleEvent): void;
    toggleSkip(id?: string, forceSeek?: boolean): boolean;
    preview(time: number, unpause: boolean, id?: string): void;
    setEditing(open: boolean): void;
    isExcluded(id: string): boolean;
    reset(): void;
}
let runtime: RuleRuntime | undefined;
export function installRuleRuntime(value: RuleRuntime): void { runtime = value; }
export function getRuleRuntime(): RuleRuntime | undefined { return runtime; }
