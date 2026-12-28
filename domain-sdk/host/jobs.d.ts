export type JobStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled' | 'interrupted';
export type ItemStatus = 'queued' | 'running' | 'downloaded' | 'skipped' | 'failed';
export interface JobView {
    id: string;
    domain: string;
    kind: string;
    title: string;
    status: JobStatus;
    profile: string | null;
    total: number;
    done: number;
    skipped: number;
    failed: number;
    createdAt: string;
    updatedAt: string;
    owner: string | null;
    error: string | null;
    meta: Record<string, unknown> | null;
}
export interface JobItemView {
    seq: number;
    id: string;
    title: string;
    subtitle: string | null;
    status: ItemStatus;
    profile: string | null;
    path: string | null;
    error: string | null;
    note: string | null;
    meta: Record<string, unknown> | null;
}
export interface JobItemInput {
    id: string;
    title: string;
    subtitle?: string | null;
    meta?: Record<string, unknown>;
}
export interface ItemOutcome {
    status: 'downloaded' | 'skipped';
    profile?: string | null;
    path?: string | null;
    note?: string | null;
    meta?: Record<string, unknown>;
}
export interface WorkerContext {
    jobId: string;
    domain: string;
    cancelled: () => Promise<boolean>;
    report: (seq: number, outcome: ItemOutcome | {
        status: 'failed';
        error: string;
    }) => Promise<void>;
    shared: Map<string, unknown>;
}
export type ItemHandler = (item: {
    seq: number;
    id: string;
    meta: Record<string, unknown>;
}, ctx: WorkerContext) => Promise<ItemOutcome>;
interface Handler {
    concurrency: (meta: Record<string, unknown>) => number;
    handle: ItemHandler;
    summary: (items: JobItemView[]) => string[];
    sweep?: () => Promise<void>;
    afterFinish?: (job: JobView, items: JobItemView[]) => void | Promise<void>;
    finalize?: (job: JobView, items: JobItemView[]) => Promise<string[]>;
}
export declare function registerJobHandler(domain: string, handler: Handler): void;
export interface CreateJobOptions {
    domain: string;
    kind: string;
    title: string;
    profile?: string | null;
    items: JobItemInput[];
    meta?: Record<string, unknown>;
    subscription?: {
        id: string;
        kind: string;
        targetId: string;
        lastJobId: string | null;
        lastCheckedAt: string | null;
        lastSeen: string[] | null;
        seenPages?: Record<string, number>;
    };
}
export declare function createJob(options: CreateJobOptions): Promise<JobView>;
export declare function spawnWorker(domain: string, jobId: string): Promise<number>;
export declare function getJob(id: string, withItems: boolean, domain?: string): Promise<{
    job: JobView;
    items?: JobItemView[];
}>;
export declare function listJobs(limit: number, activeOnly: boolean, domain?: string): Promise<JobView[]>;
export declare function runWorker(domain: string, jobId: string): Promise<void>;
export declare function patchJob(jobId: string, patch: {
    status?: JobStatus;
    error?: string | null;
    meta?: Record<string, unknown>;
}): Promise<void>;
export declare function statusLabel(status: JobStatus): string;
export declare function cancelJob(id: string, domain?: string): Promise<JobView>;
export declare function resumeJob(id: string, domain?: string): Promise<JobView>;
