import type { Clock } from "../../application/common/ports.js";

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** A clock that moves only when told to. Used by the tests and to replay the seed data through time. */
export class ManualClock implements Clock {
  #now: number;

  constructor(start: Date) {
    this.#now = start.getTime();
  }

  now(): Date {
    return new Date(this.#now);
  }

  /** Moves the clock. It never moves back. */
  set(moment: Date): void {
    this.#now = Math.max(this.#now, moment.getTime());
  }
}
