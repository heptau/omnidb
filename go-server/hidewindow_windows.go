//go:build windows

package main

import (
	"os/exec"
	"syscall"
)

// hideConsoleWindow keeps helper commands (e.g. OAuth `cmd /C ...`) from
// flashing a console window.
func hideConsoleWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}
