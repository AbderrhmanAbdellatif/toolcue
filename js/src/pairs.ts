import { NONE } from "./postings.js";

const CELLS = 3;

/** An odd number that nobody can foresee. */
const anyOdd = () => Math.floor(Math.random() * 2 ** 32) | 1;

/**
 * The lists of two neighboring words, by the numbers of the words.
 *
 * A `Map` would need an object for each pair, and there are more pairs than anything else. Here
 * a pair takes three cells of one block: its two words and its list. It stands at the place that
 * its numbers give, or at the next one that was free.
 */
export class Pairs {
  #cells = new Int32Array(1024 * CELLS);
  #size = 0;
  // They differ in each index. So no server can write tools whose pairs all want the same place.
  readonly #first = anyOdd();
  readonly #second = anyOdd();

  get(first: number, second: number): number {
    return this.#cells[this.#find(first, second) + 2]! - 1;
  }

  set(first: number, second: number, list: number): void {
    const at = this.#find(first, second);
    if (list === NONE) {
      if (this.#cells[at + 2] !== 0) this.#remove(at);
      return;
    }
    const isNew = this.#cells[at + 2] === 0;
    this.#cells[at] = first;
    this.#cells[at + 1] = second;
    this.#cells[at + 2] = list + 1;
    if (isNew && ++this.#size * CELLS * 2 > this.#cells.length) this.#grow();
  }

  #home(first: number, second: number): number {
    const mixed = Math.imul(first, this.#first) + Math.imul(second, this.#second);
    const places = this.#cells.length / CELLS;
    return (Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d) >>> (Math.clz32(places) + 1)) * CELLS;
  }

  /** The place of a pair, or the free one where it would stand. */
  #find(first: number, second: number): number {
    const cells = this.#cells;
    let at = this.#home(first, second);
    while (cells[at + 2] !== 0 && (cells[at] !== first || cells[at + 1] !== second)) {
      at = at + CELLS === cells.length ? 0 : at + CELLS;
    }
    return at;
  }

  /** Frees a place, and moves the pairs after it that would no longer be found. */
  #remove(at: number): void {
    const cells = this.#cells;
    let free = at;
    let next = at;
    this.#size -= 1;
    for (;;) {
      next = next + CELLS === cells.length ? 0 : next + CELLS;
      if (cells[next + 2] === 0) break;
      const home = this.#home(cells[next]!, cells[next + 1]!);
      const stays = free < next ? home > free && home <= next : home > free || home <= next;
      if (stays) continue;
      cells.copyWithin(free, next, next + CELLS);
      free = next;
    }
    cells.fill(0, free, free + CELLS);
  }

  #grow(): void {
    const before = this.#cells;
    this.#cells = new Int32Array(before.length * 2);
    for (let from = 0; from < before.length; from += CELLS) {
      if (before[from + 2] === 0) continue;
      const at = this.#find(before[from]!, before[from + 1]!);
      for (let cell = 0; cell < CELLS; cell++) this.#cells[at + cell] = before[from + cell]!;
    }
  }
}
