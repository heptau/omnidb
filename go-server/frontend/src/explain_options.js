// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

Portions Copyright (c) 2025-2026, Zbyněk Vanžura
*/

/// <summary>
/// The "Explain options" dialog of the query editor: which EXPLAIN options
/// (VERBOSE, SETTINGS, WAL, MEMORY, SERIALIZE, IO, ...) the Explain and Explain
/// Analyze buttons use. Choices are remembered per browser; options the
/// connected server is too old for are shown disabled with the version they
/// need.
/// </summary>

import { DEFAULT_EXPLAIN_OPTIONS, EXPLAIN_OPTION_INFO, explainOptionAvailable, normalizeExplainOptions } from "./explain_sql.js";
import { t } from "./i18n.js";
import { setMessageModalTitle, showConfirm } from "./notification_control.js";

const STORAGE_KEY = "omnidb.explain_options";

/** @returns {import("./explain_sql.js").ExplainOptions} */
export function loadExplainOptions() {
	try {
		return normalizeExplainOptions(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"));
	} catch (_) {
		return normalizeExplainOptions(null);
	}
}

/** @param {import("./explain_sql.js").ExplainOptions} opts */
function saveExplainOptions(opts) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(opts));
	} catch (_) {
		// Private window or blocked storage: the choice just lasts until reload.
	}
}

/** @param {number} since server_version_num @returns {string} e.g. "17" */
function majorOf(since) {
	return String(Math.floor(since / 10000));
}

/** @param {number} versionNum server_version_num of the connected server (0 if unknown) */
export function openExplainOptionsDialog(versionNum) {
	const current = loadExplainOptions();
	/** @type {Record<string, HTMLInputElement>} */
	const boxes = {};
	/** @type {HTMLSelectElement | null} */
	let serializeSelect = null;

	const form = document.createElement("div");
	for (const name of /** @type {Array<keyof typeof DEFAULT_EXPLAIN_OPTIONS>} */ (Object.keys(EXPLAIN_OPTION_INFO))) {
		const info = EXPLAIN_OPTION_INFO[name];
		const available = explainOptionAvailable(name, versionNum);
		const row = document.createElement("div");
		row.className = "form-check mb-1";

		const label = document.createElement("label");
		label.className = "form-check-label";
		const notes = [];
		if (info.analyze) notes.push("ANALYZE");
		if (info.plainOnly) notes.push("not ANALYZE");
		if (!available) notes.push("PostgreSQL " + majorOf(info.since) + "+");
		label.textContent = name.toUpperCase() + (notes.length ? "  (" + notes.join(", ") + ")" : "");

		if (name === "serialize") {
			row.className = "mb-1 d-flex align-items-center gap-2";
			serializeSelect = document.createElement("select");
			serializeSelect.className = "form-select form-select-sm w-auto";
			for (const v of ["NONE", "TEXT", "BINARY"]) {
				const o = document.createElement("option");
				o.value = v;
				o.textContent = v;
				serializeSelect.appendChild(o);
			}
			serializeSelect.value = current.serialize;
			serializeSelect.disabled = !available;
			row.append(label, serializeSelect);
		} else {
			const box = document.createElement("input");
			box.type = "checkbox";
			box.className = "form-check-input";
			box.checked = /** @type {boolean} */ (current[name]);
			box.disabled = !available;
			boxes[name] = box;
			label.prepend(box, " ");
			row.append(label);
		}
		form.appendChild(row);
	}

	const hint = document.createElement("div");
	hint.className = "small text-muted mt-2";
	hint.textContent = t("explain_options.hint");
	form.appendChild(hint);

	showConfirm(
		"",
		function () {
			/** @type {Record<string, unknown>} */
			const next = { ...current };
			for (const [name, box] of Object.entries(boxes)) {
				// A disabled box keeps its stored value, so upgrading the server
				// later does not silently reset the choice.
				if (!box.disabled) next[name] = box.checked;
			}
			if (serializeSelect && !serializeSelect.disabled) next.serialize = serializeSelect.value;
			saveExplainOptions(normalizeExplainOptions(next));
		},
		null,
		function () {
			setMessageModalTitle(t("explain_options.title"));
			const content = /** @type {HTMLElement} */ (document.getElementById("modal_message_content"));
			content.style.whiteSpace = "normal";
			content.innerHTML = "";
			content.appendChild(form);
		},
		false,
		t("explain_options.save"),
	);
}
