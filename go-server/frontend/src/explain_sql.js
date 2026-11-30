// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

Portions Copyright (c) 2025-2026, Zbyněk Vanžura
*/

/// <summary>
/// Builds the EXPLAIN prefix for the query editor from the user's saved option
/// choices and the connected server's version. Kept free of imports and DOM
/// access so it can be checked on its own.
/// </summary>

/**
 * @typedef {{
 *   verbose: boolean, costs: boolean, settings: boolean, buffers: boolean,
 *   timing: boolean, wal: boolean, memory: boolean, io: boolean,
 *   generic_plan: boolean, serialize: "NONE" | "TEXT" | "BINARY"
 * }} ExplainOptions
 */

/** @type {ExplainOptions} */
export const DEFAULT_EXPLAIN_OPTIONS = {
	verbose: false,
	costs: true,
	settings: false,
	buffers: true, // EXPLAIN ANALYZE has always asked for BUFFERS in OmniDB
	timing: true,
	wal: false,
	memory: false,
	io: false,
	generic_plan: false,
	serialize: "NONE",
};

/**
 * First server_version_num that accepts each option (PostgreSQL's own release
 * notes; the EXPLAIN reference page does not state them). `analyze` marks the
 * options the server rejects without ANALYZE; `plainOnly` the one it rejects
 * with it.
 * @type {Record<keyof ExplainOptions, { since: number, analyze?: boolean, plainOnly?: boolean }>}
 */
export const EXPLAIN_OPTION_INFO = {
	verbose: { since: 0 },
	costs: { since: 0 },
	buffers: { since: 0 },
	timing: { since: 0, analyze: true },
	settings: { since: 120000 },
	wal: { since: 130000, analyze: true },
	generic_plan: { since: 160000, plainOnly: true },
	serialize: { since: 170000, analyze: true },
	memory: { since: 170000 },
	io: { since: 190000, analyze: true },
};

/**
 * @param {keyof ExplainOptions} name
 * @param {number} versionNum server_version_num (0 when unknown)
 */
export function explainOptionAvailable(name, versionNum) {
	return versionNum >= EXPLAIN_OPTION_INFO[name].since;
}

/**
 * @param {boolean} analyze  EXPLAIN ANALYZE (true) or plain EXPLAIN
 * @param {boolean} json  JSON output (the graphical plan) instead of text
 * @param {ExplainOptions} opts
 * @param {number} versionNum
 * @returns {string} e.g. "explain (analyze, buffers, wal) "
 */
export function buildExplainPrefix(analyze, json, opts, versionNum) {
	/** @type {string[]} */
	const parts = [];
	if (analyze) parts.push("analyze");
	if (opts.verbose) parts.push("verbose");
	if (!opts.costs) parts.push("costs off");
	// Plain EXPLAIN has never asked for buffers; with ANALYZE it always did.
	if (analyze && opts.buffers) parts.push("buffers");
	if (analyze && !opts.timing) parts.push("timing off");
	if (opts.settings && explainOptionAvailable("settings", versionNum)) parts.push("settings");
	if (analyze && opts.wal && explainOptionAvailable("wal", versionNum)) parts.push("wal");
	if (opts.memory && explainOptionAvailable("memory", versionNum)) parts.push("memory");
	if (analyze && opts.io && explainOptionAvailable("io", versionNum)) parts.push("io");
	if (analyze && opts.serialize !== "NONE" && explainOptionAvailable("serialize", versionNum)) {
		parts.push("serialize " + (opts.serialize === "BINARY" ? "binary" : "text"));
	}
	if (!analyze && opts.generic_plan && explainOptionAvailable("generic_plan", versionNum)) parts.push("generic_plan");
	if (json) parts.push("format json");
	return parts.length ? "explain (" + parts.join(", ") + ") " : "explain ";
}

/**
 * Merge saved (possibly partial or stale) options over the defaults.
 * @param {unknown} saved
 * @returns {ExplainOptions}
 */
export function normalizeExplainOptions(saved) {
	/** @type {ExplainOptions} */
	const out = { ...DEFAULT_EXPLAIN_OPTIONS };
	if (!saved || typeof saved !== "object") return out;
	const s = /** @type {Record<string, unknown>} */ (saved);
	for (const k of /** @type {Array<keyof ExplainOptions>} */ (Object.keys(DEFAULT_EXPLAIN_OPTIONS))) {
		if (k === "serialize") {
			if (s.serialize === "NONE" || s.serialize === "TEXT" || s.serialize === "BINARY") out.serialize = s.serialize;
		} else if (typeof s[k] === "boolean") {
			/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (out))[k] = s[k];
		}
	}
	return out;
}
