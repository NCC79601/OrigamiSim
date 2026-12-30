import type { UV } from './protocol';

/** A signed material segment. Pressure marks carry measured hinge memory. */
export type Score = {
  a: UV;
  b: UV;
  kind: 'mountain' | 'valley';
  pressed?: boolean;
  angle?: number;
};
