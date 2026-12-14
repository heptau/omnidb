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
 * Search field of the object tree.
 *
 * Typing filters the tree by node name: matches are marked and shown with the path
 * to them, and nothing is opened for you. What the tree has not loaded yet is loaded
 * in the background so it can be searched too: level by level (shallow objects
 * first), a few requests at a time, through the tree's own loaders -- so every
 * node that gets loaded stays loaded and a repeated search costs nothing. The
 * server level is searched down to the database names; only the selected database
 * is searched inside (the other databases are not opened: that would switch the
 * connection). A click in the tree (not on a branch's arrow) stops the loading ("Continue" resumes it).
 */

import { t } from "./i18n.js";
import { execAjax } from "./ajax_control_bridge.js";

const CONCURRENCY = 6;

// Objects that hold lazily loaded details (columns, indexes, ...): on PostgreSQL they are opened
// only when the server says something inside them matches.
const DETAIL_TYPES = new Set(["table", "view", "mview", "foreign_table"]);

/** @param {any} name  quotes stripped: the tree shows quote_ident'ed names, the catalog does not */
const norm = (name) => String(name == null ? "" : name).replace(/"/g, "");

// Which kind of match (the server's word) a branch inside a table/view can hold; "" = none is searched.
/** @type {Record<string, string>} */
const CATEGORY_KIND = {
	column_list: "column",
	primary_key: "constraint",
	foreign_keys: "constraint",
	uniques: "constraint",
	check_list: "constraint",
	exclude_list: "constraint",
	indexes: "index",
	trigger_list: "trigger",
	inherited_list: "partition",
	partition_list: "partition",
	rule_list: "",
	statistics_list: "",
};

/** @typedef {{schemas: Set<string>, parents: Map<string, Set<string>>}} Plan  what the server found: schemas holding a match, and per table/view the kinds of match inside it */
const LOAD_TIMEOUT_MS = 20000;

/**
 * @typedef {{text: any, icon?: string, tag?: any, childNodes: TreeNode[], elementLi: HTMLElement | null,
 *   elementDiv: HTMLElement | null, parent?: TreeNode | null, elementExpCol: HTMLElement | null, expanded: boolean}} TreeNode
 * @typedef {{childNodes: TreeNode[], nodeAfterOpenEvent?: (n: TreeNode) => void}} Tree
 */

/** @param {TreeNode} n */
function isPlaceholder(n) {
	return n.childNodes.length === 1 && /node-spin/.test(n.childNodes[0].icon || "");
}

/** Group nodes ("Tables (12)", lists) are containers, not objects: their names are not searched. @param {TreeNode} n */
function isContainer(n) {
	return /_list$/.test((n.tag && n.tag.type) || "") || /\(\d+\)\s*$/.test(String(n.text == null ? "" : n.text));
}

/** @param {HTMLElement | null} el @param {string} display */
function setDisplay(el, display) {
	if (el && el.style.display !== display) el.style.display = display;
}

/**
 * @param {{getTab: () => any, input: HTMLInputElement, status: HTMLElement, treeDiv: HTMLElement}} p_opts
 */
export function installTreeSearch(p_opts) {
	const { input, status, treeDiv } = p_opts;
	/** @type {WeakSet<TreeNode>} */
	const failed = new WeakSet();
	/** @type {Plan | null} */
	let plan = null;
	let planTimer = 0;
	let runId = 0;
	let running = false;
	let stopped = false;
	let loadedCount = 0;
	let matchCount = 0;
	let filterTimer = 0;

	const getTree = () => /** @type {Tree | null} */ (p_opts.getTab().tree || null);

	/** @param {TreeNode} n */
	function selectedDatabaseOnly(n) {
		if (!n.tag || n.tag.type !== "database") return true;
		const selected = p_opts.getTab().selectedDatabase;
		return String(n.tag.database) === String(selected);
	}

	/** Branches the server's answer rules out (PostgreSQL only; without a plan everything is searched). @param {TreeNode} n */
	function pruned(n) {
		if (!plan || !n.tag) return false;
		if (n.tag.type === "schema") return !plan.schemas.has(norm(n.tag.schema));
		if (DETAIL_TYPES.has(n.tag.type)) return !plan.parents.has(norm(n.tag.schema) + "\0" + norm(n.text));
		const kind = CATEGORY_KIND[n.tag.type];
		const owner = n.parent;
		if (kind !== undefined && owner && owner.tag && DETAIL_TYPES.has(owner.tag.type)) {
			const kinds = plan.parents.get(norm(owner.tag.schema) + "\0" + norm(owner.text));
			return !kinds || !kinds.has(kind);
		}
		return false;
	}

	/** @param {TreeNode} n @param {boolean} isRoot */
	function needsLoad(n, isRoot) {
		if (failed.has(n) || !selectedDatabaseOnly(n) || pruned(n)) return false;
		return isPlaceholder(n) || (isRoot && n.childNodes.length === 0);
	}

	/** Loads one node through the tree's own loader; resolves when it has finished (or failed). @param {TreeNode} n @param {Tree} tree */
	function load(n, tree) {
		return new Promise((resolve) => {
			const spin = n.childNodes[0];
			const scroll = treeDiv.scrollTop;
			try {
				if (tree.nodeAfterOpenEvent) tree.nodeAfterOpenEvent(n);
			} catch (e) {
				failed.add(n);
				resolve(undefined);
				return;
			}
			// Some loaders scroll the tree to the node they open.
			treeDiv.scrollTop = scroll;
			const started = Date.now();
			const timer = window.setInterval(() => {
				const done = !isPlaceholder(n) && (!spin || !n.childNodes.includes(spin)) && (spin || n.childNodes.length > 0);
				if (done || Date.now() - started > LOAD_TIMEOUT_MS || runId < 0) {
					window.clearInterval(timer);
					if (!done) failed.add(n);
					else loadedCount++;
					resolve(undefined);
				}
			}, 100);
		});
	}

	function setStatus() {
		status.textContent = "";
		status.classList.remove("omnidb__tree-filter__status--running");
		if (!input.value.trim()) {
			status.style.display = "none";
			return;
		}
		status.style.display = "";
		if (running) {
			status.classList.add("omnidb__tree-filter__status--running");
			const label = document.createElement("span");
			label.textContent =
				t("tree.search_loading", { count: loadedCount }) + (matchCount ? " · " + t("tree.search_found", { count: matchCount }) : "") + " · ";
			const pause = document.createElement("a");
			pause.href = "#";
			pause.textContent = t("tree.search_pause");
			pause.addEventListener("click", (e) => {
				e.preventDefault();
				stop();
			});
			status.append(label, pause);
		} else if (stopped) {
			const label = document.createElement("span");
			label.textContent = t("tree.search_stopped") + " · ";
			const link = document.createElement("a");
			link.href = "#";
			link.textContent = t("tree.search_resume");
			link.addEventListener("click", (e) => {
				e.preventDefault();
				crawl();
			});
			status.append(label, link);
		} else if (matchCount === 0) {
			status.textContent = t("tree.no_matches");
		} else {
			status.textContent = t("tree.search_found", { count: matchCount });
		}
	}

	/** Shows the nodes that match (and the path to them), hides the rest, restores everything when the text is empty. */
	function applyFilter() {
		const tree = getTree();
		if (!tree) return;
		const q = input.value.trim().toLowerCase();
		if (q === "") {
			(function show(/** @type {TreeNode[]} */ nodes) {
				for (const n of nodes) {
					setDisplay(n.elementLi, "");
					if (n.elementLi) n.elementLi.classList.remove("omnidb__tree-hit", "omnidb__tree-pending");
					show(n.childNodes);
				}
			})(tree.childNodes);
			return;
		}
		matchCount = 0;
		/** @returns {boolean} whether the node or something below it matches */
		function walk(/** @type {TreeNode} */ n, /** @type {boolean} */ forceShow) {
			const self = !isContainer(n) && String(n.text == null ? "" : n.text).toLowerCase().includes(q);
			let below = false;
			// A matching node the user has opened by hand shows everything inside it.
			const showAll = forceShow || (self && n.expanded);
			for (const c of n.childNodes) if (walk(c, showAll)) below = true;
			// While the search is unfinished a branch that has not been loaded yet may still hold a match: keep it, dimmed.
			const pending = (running || stopped) && isPlaceholder(n) && selectedDatabaseOnly(n) && !pruned(n);
			setDisplay(n.elementLi, forceShow || self || below || pending ? "" : "none");
			if (n.elementLi) n.elementLi.classList.toggle("omnidb__tree-pending", pending && !self && !below);
			if (n.elementLi) n.elementLi.classList.toggle("omnidb__tree-hit", self);
			if (self) matchCount++;
			return self || below;
		}
		for (const n of tree.childNodes) walk(n, false);
	}

	function refresh() {
		applyFilter();
		setStatus();
	}

	/** Whether part of the searchable tree is still unloaded (e.g. after a branch was reloaded by opening it). */
	function hasWork() {
		const tree = getTree();
		if (!tree) return false;
		const walk = (/** @type {TreeNode[]} */ nodes, /** @type {boolean} */ top) =>
			nodes.some((n) => needsLoad(n, top) || (selectedDatabaseOnly(n) && !pruned(n) && walk(n.childNodes, false)));
		return walk(tree.childNodes, true);
	}

	/** The unloaded nodes on the shallowest level that has any (read from the live tree: a branch reloaded meanwhile is picked up). @param {Tree} tree */
	function shallowestWork(tree) {
		let level = tree.childNodes;
		let top = true;
		while (level.length) {
			const todo = level.filter((n) => needsLoad(n, top));
			if (todo.length) return todo;
			top = false;
			level = level.flatMap((n) => (selectedDatabaseOnly(n) && !pruned(n) ? n.childNodes : []));
		}
		return [];
	}

	/** Loads the unloaded part of the tree, one level at a time. */
	async function crawl() {
		const tree = getTree();
		if (!tree || running) return;
		const my = ++runId;
		running = true;
		stopped = false;
		setStatus();
		try {
			for (;;) {
				if (my !== runId || getTree() !== tree) break;
				const todo = shallowestWork(tree);
				if (!todo.length) break;
				let next = 0;
				await Promise.all(
					Array.from({ length: CONCURRENCY }, async () => {
						while (my === runId && next < todo.length) await load(todo[next++], tree);
					}),
				);
				if (my !== runId) break;
				refresh();
			}
		} finally {
			if (my === runId) running = false;
			refresh();
		}
	}

	function stop() {
		if (!running) return;
		runId++;
		running = false;
		stopped = true;
		setStatus();
	}

	/** PostgreSQL: asks the server which schemas and tables hold a match, so only those branches are loaded. */
	function startSearch() {
		const query = input.value.trim();
		const tab = p_opts.getTab();
		if (!query) return;
		if (tab.selectedDBMS !== "postgresql") {
			plan = null;
			if (!running) crawl();
			return;
		}
		const token = ++planToken;
		execAjax(
			"/search_objects_postgresql/",
			JSON.stringify({ p_database_index: tab.selectedDatabaseIndex, p_tab_id: tab.tab_id, p_query: query }),
			(/** @type {{v_data: Array<{schema: string, parent: string, kind: string}>}} */ r) => {
				if (token !== planToken || input.value.trim() !== query) return;
				plan = { schemas: new Set(), parents: new Map() };
				for (const hit of r.v_data) {
					plan.schemas.add(norm(hit.schema));
					if (!hit.parent) continue;
					const key = norm(hit.schema) + "\0" + norm(hit.parent);
					const kinds = plan.parents.get(key) || new Set();
					kinds.add(hit.kind);
					plan.parents.set(key, kinds);
				}
				runId++;
				running = false;
				crawl();
			},
			// The catalog query failed: fall back to searching everything.
			() => {
				if (token !== planToken) return;
				plan = null;
				if (!running) crawl();
			},
			"box",
			false,
		);
	}
	let planToken = 0;

	input.addEventListener("input", () => {
		planToken++;
		clearTimeout(planTimer);
		if (input.value.trim() === "") {
			runId++;
			running = false;
			stopped = false;
			plan = null;
			refresh();
			return;
		}
		refresh();
		stopped = false;
		planTimer = window.setTimeout(startSearch, 300);
	});
	// Opening or closing a branch (the arrow) is not "using" the tree: loading goes on.
	treeDiv.addEventListener(
		"pointerdown",
		(e) => {
			if (e.target instanceof Element && e.target.closest(".exp_col")) return;
			stop();
		},
		true,
	);
	// Opening or closing a branch by hand changes what is shown inside it.
	treeDiv.addEventListener("click", () => {
		if (input.value.trim()) window.setTimeout(refresh, 0);
	});

	// Nodes arriving from a load, or from the user opening a branch, are filtered as they appear.
	new MutationObserver(() => {
		if (!input.value.trim() || filterTimer) return;
		// At most one pass every 400 ms (a steady stream of loads must not postpone it for ever).
		filterTimer = window.setTimeout(() => {
			filterTimer = 0;
			refresh();
			// Opening a branch reloads it; what that dropped is fetched again (unless the user paused).
			if (!running && !stopped && hasWork()) crawl();
		}, 400);
	}).observe(treeDiv, { childList: true, subtree: true });
}
