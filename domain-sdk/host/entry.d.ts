/** 仅限 Steam 的登录与挂机 worker。宿主负责白名单、身份、日志和代号复核。 */
export declare function spawnDetached(args: string[], logName: string, extraEnv?: Record<string, string>): number
export declare function checkDetached(): Promise<void>
