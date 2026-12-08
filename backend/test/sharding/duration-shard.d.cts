export declare function partitionByDuration(
  paths: readonly string[],
  timings: Readonly<Record<string, number>>,
  shardCount: number,
): string[][];
export declare function toShardKey(root: string, absolute: string): string;
export declare function median(values: number[]): number;
