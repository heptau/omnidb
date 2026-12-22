// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

Portions Copyright (c) 2025-2026, Zbyněk Vanžura
*/

/// <summary>
/// Reading a text file the user picked. File.text() always decodes UTF-8 and
/// silently turns every other byte into U+FFFD, which would then be written
/// to the database; here a file in another encoding is refused instead.
/// </summary>

import { t } from "./i18n.js";

/**
 * @param {ArrayBuffer | Uint8Array} data
 * @returns {string} the text, without a byte order mark
 * @throws {Error} when the bytes are neither UTF-8 nor UTF-16 with a byte order mark
 */
export function decodeText(data) {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	let encoding = "utf-8";
	if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
	else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
	try {
		return new TextDecoder(encoding, { fatal: true }).decode(bytes);
	} catch {
		throw new Error(t("import.not_utf8"));
	}
}

/**
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function readTextFile(file) {
	return decodeText(await file.arrayBuffer());
}
