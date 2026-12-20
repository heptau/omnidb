package main

import (
	"errors"
	"fmt"
	"os"
	"strings"
)

// resetPasskeysFlag returns the username given to --reset-passkeys (either
// "--reset-passkeys NAME" or "--reset-passkeys=NAME"), and whether the flag
// was present at all.
func resetPasskeysFlag(args []string) (string, bool) {
	for i, a := range args {
		if a == "--reset-passkeys" {
			if i+1 < len(args) {
				return args[i+1], true
			}
			return "", true
		}
		if v, ok := strings.CutPrefix(a, "--reset-passkeys="); ok {
			return v, true
		}
	}
	return "", false
}

// runResetPasskeysCommand implements `omnidb-server --reset-passkeys <user>
// [-d <homedir>]`: turns passkey enforcement off for the user (their passkeys
// stay registered) so the password works again and a sole superuser who lost
// their passkey is never locked out. Modelled on --set-password.
func runResetPasskeysCommand(args []string) error {
	username, _ := resetPasskeysFlag(args)
	if username == "" {
		return errors.New("usage: omnidb-server --reset-passkeys <username> [-d <homedir>]")
	}
	if isAppMode(args) {
		return errors.New("--reset-passkeys is for server mode; the desktop app (-A) signs in automatically")
	}
	db, err := openAppDB(nil)
	if err != nil {
		return err
	}
	defer db.Close()

	user, err := lookupAppUser(db, username)
	if err != nil {
		return fmt.Errorf("no such user: %s", username)
	}
	if err := setPasskeyRequired(db, user.ID, false); err != nil {
		return err
	}
	path, _ := resolveAppDBPath(nil)
	fmt.Fprintf(os.Stderr, "omnidb-server: passkey enforcement turned off for %q in %s; the password works again\n", username, path)
	return nil
}
