// Test helpers: read a response body as the shape the contract promises (fetch types it as unknown).
import type { Participant } from "../src/shared/contract.ts";

export const json = <T>(res: Response): Promise<T> => res.json() as Promise<T>;
/** What POST /join returns: the participant plus the key that acts as them (#54). */
export type Joined = Participant & { key: string };
