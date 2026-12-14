// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

The MIT License (MIT)

Portions Copyright (c) 2015-2026, The OmniDB Team
Portions Copyright (c) 2017-2026, 2ndQuadrant Limited
Portions Copyright (c) 2025-2026, Zbyněk Vanžura

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

/**
 * The shared search field: a pill-shaped input with a magnifier on the left and
 * a clear button on the right that shows only while there is text. Used by every
 * filter box in the app (result rows, object tree, roles, databases).
 */

import { t } from "./i18n.js";

/** @param {string} s */
function esc(s) {
	return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Markup for a search field; call bindSearchbox on the element once it is in the DOM.
 * @param {{id?: string, placeholder: string, block?: boolean}} p_opts block: fill the width of the parent
 * @returns {string}
 */
export function searchboxHtml(p_opts) {
	const clear = esc(t("common.clear"));
	const label = esc(p_opts.placeholder);
	return (
		'<div class="omnidb__searchbox' + (p_opts.block ? " omnidb__searchbox--block" : "") + '">' +
		'<i class="fas fa-search omnidb__searchbox__icon" aria-hidden="true"></i>' +
		'<input type="text"' + (p_opts.id ? ' id="' + esc(p_opts.id) + '"' : "") +
		' class="omnidb__searchbox__input" autocomplete="off" spellcheck="false" placeholder="' + label + '" aria-label="' + label + '">' +
		'<button type="button" class="omnidb__searchbox__clear" tabindex="-1" title="' + clear + '" aria-label="' + clear + '">' +
		'<span class="omnidb__searchbox__clear-glyph"><i class="fas fa-times"></i></span></button>' +
		"</div>"
	);
}

/**
 * Wires the clear button and Escape (clears the text first, only then lets Escape
 * bubble up) of a field made by searchboxHtml. Both fire a normal "input" event.
 * @param {ParentNode} p_scope the field itself or any ancestor holding exactly this one
 * @returns {HTMLInputElement}
 */
export function bindSearchbox(p_scope) {
	const input = /** @type {HTMLInputElement} */ (p_scope.querySelector(".omnidb__searchbox__input"));
	const clear = () => {
		input.value = "";
		input.dispatchEvent(new Event("input", { bubbles: true }));
	};
	/** @type {HTMLElement} */ (p_scope.querySelector(".omnidb__searchbox__clear")).addEventListener("click", () => {
		clear();
		input.focus();
	});
	input.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && input.value) {
			e.stopPropagation();
			clear();
		}
	});
	return input;
}

/**
 * A ready, bound search field element.
 * @param {{placeholder: string, block?: boolean}} p_opts
 * @returns {{root: HTMLElement, input: HTMLInputElement}}
 */
export function createSearchbox(p_opts) {
	const holder = document.createElement("div");
	holder.innerHTML = searchboxHtml(p_opts);
	const root = /** @type {HTMLElement} */ (holder.firstElementChild);
	return { root, input: bindSearchbox(root) };
}
