import { customAlphabet } from "nanoid";

// 16 characters from a 32-letter alphabet (no look-alikes l, o, 0, 1), from Node's secure
// random source: about 80 bits, so a tracking link can't be guessed.
export const newToken = customAlphabet("abcdefghijkmnpqrstuvwxyz23456789", 16);
