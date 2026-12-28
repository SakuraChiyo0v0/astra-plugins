import type { SessionProvider, SessionView } from './domain.ts'
export type { SessionView }
export declare function digestOf(cookie: string): string
export declare function absentView(
  base: {
    domain: string
    label: string
    howToLogin: string
  },
  file: string,
): SessionView
export declare function removeFile(file: string): void
