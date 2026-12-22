package main

import (
	"fmt"
	"regexp"
	"strings"
)

// Read-only connections.
//
// A connection flagged read_only refuses writes in two layers:
//
//  1. Session level, where the engine has a switch for it: PostgreSQL
//     default_transaction_read_only, MySQL/MariaDB transaction_read_only /
//     tx_read_only and SQLite PRAGMA query_only (see the open*Target
//     functions). The server itself then rejects every write, whatever the
//     statement looks like.
//  2. A statement guard (checkReadOnlySQL) on the paths that run user SQL --
//     the query editor, the console and Edit Data saves. It is the only layer
//     for Oracle, SQL Server and Firebird, which have no session-wide
//     read-only mode.
//
// This is a safety net against accidental changes (the production tab left
// open at 5 pm), not a security boundary: a user can still issue `SET
// default_transaction_read_only = off` on engines where the guard lets other
// statements through, and side-effecting functions are not recognised. For a
// hard guarantee, connect with a database role that has no write privileges.

// readOnlyAllowedFirstWords are the leading keywords of statements that only
// read (or manage a transaction). Anything else is refused.
var readOnlyAllowedFirstWords = map[string]bool{
	"select": true, "with": true, "show": true, "describe": true, "desc": true, "explain": true,
	"values": true, "table": true, "pragma": true, "use": true, "set": true, "reset": true,
	"begin": true, "start": true, "commit": true, "end": true, "rollback": true, "abort": true,
	"savepoint": true, "release": true,
}

// readOnlyWriteWord matches a keyword that writes, anywhere in a statement
// that otherwise starts like a read (a data-modifying CTE, EXPLAIN ANALYZE
// of an UPDATE, SELECT ... INTO, SELECT ... FOR UPDATE).
var readOnlyWriteWord = regexp.MustCompile(`(?i)\b(insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|into|exec|execute)\b`)

// readOnlyBegin matches the forms of BEGIN that open a transaction. The other
// ones open a PL/SQL or T-SQL block, whose content the guard cannot judge (a
// procedure call has no keyword of its own).
var readOnlyBegin = regexp.MustCompile(`(?i)^begin\s*(;|$|(work|tran|transaction|isolation|read|not|deferrable|deferred|immediate|exclusive|concurrent)\b)`)

// readOnlyReadWrite matches a transaction opened as writable, which overrides
// a session's read-only default.
var readOnlyReadWrite = regexp.MustCompile(`(?i)\bread\s+write\b`)

// readOnlyShowCreate is the one read that contains a write keyword (MySQL).
var readOnlyShowCreate = regexp.MustCompile(`(?i)^show\s+create\b`)

// readOnlyPragma matches the PRAGMAs that take an argument without changing
// anything; for every other one, PRAGMA name(value) is an assignment.
var readOnlyPragma = regexp.MustCompile(`(?i)^pragma\s+([^\s.(]+\s*\.\s*)?(table_info|table_xinfo|table_list|index_info|index_xinfo|index_list|foreign_key_list|foreign_key_check|integrity_check|quick_check)\s*\(`)

// readOnlyUnsafeSet matches a SET/RESET that would lift a session-level
// read-only mode.
var readOnlyUnsafeSet = regexp.MustCompile(`(?i)read[_\s]*(only|write)`)

// sqlSkeleton blanks out string literals, quoted identifiers and comments, so
// keyword searches only see real SQL. Dollar quoting is not handled: a body
// that merely mentions a keyword is refused, which errs on the safe side.
func sqlSkeleton(sqlText string) string {
	return blankSQL(sqlText, false)
}

// blankSQL is sqlSkeleton, optionally reading [...] as a quoted identifier
// (SQL Server, SQLite) rather than as an array subscript (PostgreSQL).
func blankSQL(sqlText string, brackets bool) string {
	var b strings.Builder
	runes := []rune(sqlText)
	for i := 0; i < len(runes); i++ {
		c := runes[i]
		switch {
		case c == '-' && i+1 < len(runes) && runes[i+1] == '-':
			for i < len(runes) && runes[i] != '\n' {
				i++
			}
			b.WriteByte(' ')
		case c == '/' && i+1 < len(runes) && runes[i+1] == '*':
			i += 2
			for i+1 < len(runes) && !(runes[i] == '*' && runes[i+1] == '/') {
				i++
			}
			i++
			b.WriteByte(' ')
		case c == '\'' || c == '"' || c == '`':
			for i++; i < len(runes) && runes[i] != c; i++ {
			}
			b.WriteString("''")
		case c == '[' && brackets:
			for i++; i < len(runes); i++ {
				if runes[i] == ']' {
					if i+1 < len(runes) && runes[i+1] == ']' {
						i++
						continue
					}
					break
				}
			}
			b.WriteString("[]")
		default:
			b.WriteRune(c)
		}
	}
	return b.String()
}

// findWriteWord returns the first keyword in a skeleton that writes, or "".
// TRUNCATE(x, 2) and INSERT(s, 1, 2, t) are MySQL functions, not statements.
func findWriteWord(skel string) string {
	for _, m := range readOnlyWriteWord.FindAllStringIndex(skel, -1) {
		word := strings.ToUpper(skel[m[0]:m[1]])
		if (word == "TRUNCATE" || word == "INSERT") && strings.HasPrefix(strings.TrimLeft(skel[m[1]:], " \t\r\n"), "(") {
			continue
		}
		return word
	}
	return ""
}

// checkReadOnlySQL returns an error naming the first statement of sqlText
// that is not known to be read-only.
func checkReadOnlySQL(sqlText string) error {
	statements := splitSQLStatements(sqlText)
	if len(statements) == 0 {
		statements = []string{sqlText}
	}
	for _, stmt := range statements {
		skel := strings.TrimLeft(sqlSkeleton(stmt), " \t\r\n(")
		if skel == "" {
			continue
		}
		fields := strings.Fields(skel)
		first := strings.ToLower(strings.TrimRight(fields[0], ";"))
		if !readOnlyAllowedFirstWords[first] {
			return fmt.Errorf("this connection is read-only: %s statements are not allowed", strings.ToUpper(first))
		}
		switch first {
		case "set", "reset":
			if readOnlyUnsafeSet.MatchString(skel) {
				return fmt.Errorf("this connection is read-only: its read-only mode cannot be changed")
			}
		case "pragma":
			if strings.Contains(skel, "=") || (strings.Contains(skel, "(") && !readOnlyPragma.MatchString(skel)) {
				return fmt.Errorf("this connection is read-only: PRAGMA assignments are not allowed")
			}
		case "begin", "start":
			if first == "begin" && !readOnlyBegin.MatchString(skel) {
				return fmt.Errorf("this connection is read-only: BEGIN blocks are not allowed")
			}
			if readOnlyReadWrite.MatchString(skel) {
				return fmt.Errorf("this connection is read-only: its read-only mode cannot be changed")
			}
		}
		// Every statement is searched, whatever it starts with: SQL Server
		// needs no semicolon between statements, so "SET NOCOUNT ON DELETE
		// FROM t" is two of them. Both readings of [...] are searched, as a
		// quote inside the brackets would otherwise hide what follows.
		for _, text := range []string{skel, blankSQL(stmt, true)} {
			text = readOnlyShowCreate.ReplaceAllString(strings.TrimSpace(text), "show")
			if word := findWriteWord(text); word != "" {
				return fmt.Errorf("this connection is read-only: %s is not allowed", word)
			}
		}
	}
	return nil
}

// readOnlyError is the message for operations that are writes by definition
// (saving Edit Data changes).
func readOnlyError() error {
	return fmt.Errorf("this connection is read-only")
}
