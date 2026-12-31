import { defaults, makeGuide, type Settings } from "../config/guide";
import { releases } from "../config/releases";
import { checkerSystem, readerSystem, triageSystem } from "./agents/prompts";
import { sha256 } from "./hash";
import { MODEL } from "./model";

/** A short fingerprint of everything that shapes a suggestion: the model, the three instructions and the rules. Change one word and it changes. */
export const versionOf = (s: Settings) => sha256(JSON.stringify([MODEL, readerSystem, checkerSystem(s), triageSystem, makeGuide(s), s])).slice(0, 8);
export const version = versionOf(defaults);
export const release = releases.find((r) => r.version === version);
