// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

Portions Copyright (c) 2025-2026, Zbyněk Vanžura
*/

/// <summary>
/// Writing SQL text for an engine. Pure functions.
/// </summary>

/**
 * SQL Server converts a literal without N through the database's code page,
 * turning anything outside it into "?".
 *
 * @param {string} text
 * @param {string | null | undefined} technology
 * @returns {string}
 */
export function sqlStringPrefix(text, technology) {
	return technology === "mssql" && /[^\x00-\x7f]/.test(text) ? "N" : "";
}

// Mirrors reservedIdents in go-server/export_sql.go, shortened to the words
// that plausibly name a column.
const RESERVED = new Set(
	(
		"access add all alter analyse analyze and any array as asc audit authorization backup before begin between binary both break by " +
		"call cascade case cast change char character check close cluster collate collation column comment commit compress condition " +
		"connect constraint contains continue convert create cross cube current current_date current_time current_timestamp current_user " +
		"cursor database databases date day decimal declare default delete desc describe distinct distributed div do double drop dual dump " +
		"each else empty end escape except exclusive exec execute exists exit explain external false fetch file filter float for force " +
		"foreign from full function generated get global grant group grouping groups having hour identified identity if ignore immediate " +
		"in increment index initial inner insert int integer intersect interval into is join key keys kill lag lead leading leave left " +
		"level like limit linear lines load local lock long loop match merge minus minute mod mode modify month national natural not " +
		"null number numeric of off offline offset on online only open option or order outer over overlaps parameter partition percent " +
		"plan position precision primary print prior procedure public purge range rank raw read real recursive references release rename " +
		"repeat replace require resource restrict return returning revoke right role rollback row rowid rownum rows rule save schema " +
		"second select separator session set share show signal similar size smallint some spatial specific sql start statistics stored " +
		"successful synonym sysdate system table then time timestamp to top trailing transaction trigger true truncate uid union unique " +
		"unlock unsigned update usage use user using validate value values varchar variable verbose view virtual when where while window " +
		"with within write year"
	).split(" "),
);

/**
 * Quotes an identifier unless the engine reads the bare name as the same one.
 *
 * @param {string} name
 * @param {string | null | undefined} technology
 * @returns {string}
 */
export function quoteSQLIdentifier(name, technology) {
	let plain = /^[a-z_][a-z0-9_]*$/;
	if (technology === "oracle" || technology === "firebird") plain = /^[A-Z_][A-Z0-9_$]*$/;
	else if (technology === "mssql") plain = /^[A-Za-z_][A-Za-z0-9_]*$/;
	if (plain.test(name) && !RESERVED.has(name.toLowerCase())) return name;
	if (technology === "mysql" || technology === "mariadb") return "`" + name.replace(/`/g, "``") + "`";
	if (technology === "mssql") return "[" + name.replace(/]/g, "]]") + "]";
	return '"' + name.replace(/"/g, '""') + '"';
}
